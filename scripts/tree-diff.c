/*
 * Parse files with two builds of one grammar and compare the trees.
 * Built and run by tree-compare.mjs, which judges what differs.
 *
 *   tree-diff compare OLD.so NEW.so SYMBOL TIMEOUT JOBS   < NUL-separated paths
 *     One line per file that is not the same clean parse in both builds:
 *       INDEX OLD NEW DIFFERS   OLD and NEW: ok | crash | timeout | unread
 *     then: done COMPARED OLD_ERRORS NEW_ERRORS BYTES
 *     Without the `done` line the run is incomplete. Exit 0, or 2 on a usage or internal error.
 *
 *   tree-diff dump OLD.so NEW.so SYMBOL TIMEOUT FILE
 *     Both trees in preorder, one node per line, a line `--` between them:
 *       DEPTH NAMED MISSING START END FIELD TYPE   (tab-separated, byte offsets)
 *
 * Workers are processes, so a parser that crashes or never returns costs one worker: the
 * parent sees which file and which build it was in, records that and starts another worker.
 * The time limit is an alarm, so it also stops a loop inside the external scanner.
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>
#include <tree_sitter/api.h>

#define MAX_JOBS 64

enum stage { IDLE, IN_OLD, IN_NEW };

struct shared {
  atomic_long next, compared, old_errors, new_errors, bytes;
  struct {
    atomic_long index;
    atomic_int stage;
  } worker[MAX_JOBS];
};

static struct shared *shared;
static char **paths;
static long path_count;
static const TSLanguage *languages[2];
static unsigned timeout_s;

static void die(const char *what, const char *detail) {
  fprintf(stderr, "tree-diff: %s: %s\n", what, detail);
  exit(2);
}

static const TSLanguage *load(const char *so, const char *symbol) {
  void *handle = dlopen(so, RTLD_NOW | RTLD_LOCAL);
  if (!handle) die("dlopen", dlerror());
  const TSLanguage *(*language)(void) = (const TSLanguage *(*)(void))dlsym(handle, symbol);
  if (!language) die("dlsym", dlerror());
  return language();
}

static char *read_file(const char *path, uint32_t *length) {
  FILE *file = fopen(path, "rb");
  if (!file) return NULL;
  char *text = NULL;
  long size;
  if (fseek(file, 0, SEEK_END) == 0 && (size = ftell(file)) >= 0 && size < UINT32_MAX) {
    rewind(file);
    text = malloc(size + 1);
    if (text && fread(text, 1, size, file) != (size_t)size) {
      free(text);
      text = NULL;
    }
    *length = (uint32_t)size;
  }
  fclose(file);
  return text;
}

static TSParser *new_parser(const TSLanguage *language) {
  TSParser *parser = ts_parser_new();
  if (!ts_parser_set_language(parser, language)) die("set_language", "incompatible grammar ABI");
  return parser;
}

static TSTree *parse(TSParser *parser, const char *text, uint32_t length) {
  alarm(timeout_s);
  ts_parser_reset(parser);
  TSTree *tree = ts_parser_parse_string(parser, NULL, text, length);
  alarm(0);
  return tree;
}

static bool same_node(TSTreeCursor *a, TSTreeCursor *b) {
  TSNode m = ts_tree_cursor_current_node(a), n = ts_tree_cursor_current_node(b);
  const char *f = ts_tree_cursor_current_field_name(a), *g = ts_tree_cursor_current_field_name(b);
  return ts_node_start_byte(m) == ts_node_start_byte(n) &&
    ts_node_end_byte(m) == ts_node_end_byte(n) &&
    ts_node_is_named(m) == ts_node_is_named(n) &&
    ts_node_is_missing(m) == ts_node_is_missing(n) &&
    strcmp(ts_node_type(m), ts_node_type(n)) == 0 &&
    (f && g ? strcmp(f, g) == 0 : f == g);
}

static bool same_tree(const TSTree *old_tree, const TSTree *new_tree) {
  TSTreeCursor a = ts_tree_cursor_new(ts_tree_root_node(old_tree));
  TSTreeCursor b = ts_tree_cursor_new(ts_tree_root_node(new_tree));
  bool same = true;
  for (bool more = true; more && (same = same_node(&a, &b));) {
    bool p = ts_tree_cursor_goto_first_child(&a), q = ts_tree_cursor_goto_first_child(&b);
    // no child: the next sibling, or an ancestor's
    while (p == q && !p) {
      p = ts_tree_cursor_goto_next_sibling(&a);
      q = ts_tree_cursor_goto_next_sibling(&b);
      if (p != q || p) break;
      p = ts_tree_cursor_goto_parent(&a);
      q = ts_tree_cursor_goto_parent(&b);
      if (p != q) break;
      if (!p) {
        more = false;
        break;
      }
      p = q = false;
    }
    if (p != q) {
      same = false;
      break;
    }
  }
  ts_tree_cursor_delete(&a);
  ts_tree_cursor_delete(&b);
  return same;
}

// One short write to a pipe is atomic, so workers can share stdout.
static void report(long index, const char *old_status, const char *new_status, bool differs) {
  char line[96];
  int length = snprintf(line, sizeof line, "%ld %s %s %d\n", index, old_status, new_status, differs);
  if (write(STDOUT_FILENO, line, length) != length) _exit(2);
}

// `old_failed` is set when an earlier worker died in the old build: only the new one is tried.
static void compare_file(int id, TSParser **parsers, long index, const char *old_failed) {
  uint32_t length = 0;
  atomic_store(&shared->worker[id].index, index);
  char *text = read_file(paths[index], &length);
  if (!text) {
    report(index, "unread", "unread", false);
    return;
  }
  TSTree *old_tree = NULL;
  if (!old_failed) {
    atomic_store(&shared->worker[id].stage, IN_OLD);
    old_tree = parse(parsers[0], text, length);
  }
  atomic_store(&shared->worker[id].stage, IN_NEW);
  TSTree *new_tree = parse(parsers[1], text, length);
  atomic_store(&shared->worker[id].stage, IDLE);

  atomic_fetch_add(&shared->compared, 1);
  atomic_fetch_add(&shared->bytes, length);
  atomic_fetch_add(&shared->new_errors, ts_node_has_error(ts_tree_root_node(new_tree)));
  if (old_failed) {
    report(index, old_failed, "ok", true);
  } else {
    atomic_fetch_add(&shared->old_errors, ts_node_has_error(ts_tree_root_node(old_tree)));
    if (!same_tree(old_tree, new_tree)) report(index, "ok", "ok", true);
    ts_tree_delete(old_tree);
  }
  ts_tree_delete(new_tree);
  free(text);
}

static pid_t start_worker(int id, long retry, const char *old_failed) {
  atomic_store(&shared->worker[id].stage, IDLE);
  pid_t pid = fork();
  if (pid < 0) die("fork", "failed");
  if (pid > 0) return pid;
  TSParser *parsers[2] = {new_parser(languages[0]), new_parser(languages[1])};
  if (retry >= 0) compare_file(id, parsers, retry, old_failed);
  long index;
  while ((index = atomic_fetch_add(&shared->next, 1)) < path_count) compare_file(id, parsers, index, NULL);
  _exit(0);
}

static void read_paths(void) {
  size_t capacity = 0, size = 0;
  ssize_t length;
  char *path = NULL;
  while ((length = getdelim(&path, &size, 0, stdin)) > 0) {
    if ((size_t)path_count == capacity) {
      capacity = capacity ? capacity * 2 : 1024;
      paths = realloc(paths, capacity * sizeof *paths);
    }
    paths[path_count++] = strdup(path);
  }
  free(path);
}

static int compare(int jobs) {
  read_paths();
  shared = mmap(NULL, sizeof *shared, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0);
  if (shared == MAP_FAILED) die("mmap", "failed");
  pid_t pids[MAX_JOBS];
  // the file a worker died on in the old build, which its replacement starts with
  struct {
    long index;
    const char *failure;
  } retry[MAX_JOBS];
  for (int id = 0; id < jobs; id++) {
    retry[id].index = -1;
    pids[id] = start_worker(id, -1, NULL);
  }

  int status;
  pid_t pid;
  while ((pid = wait(&status)) > 0) {
    int id = 0;
    while (id < jobs && pids[id] != pid) id++;
    if (id == jobs || (WIFEXITED(status) && WEXITSTATUS(status) == 0)) continue;
    int stage = atomic_load(&shared->worker[id].stage);
    long index = atomic_load(&shared->worker[id].index);
    // SIGKILL comes from outside (out of memory), so it says nothing about the parser
    if (stage == IDLE || !WIFSIGNALED(status)) die("a worker failed outside the parsers", paths[index]);
    if (WTERMSIG(status) == SIGKILL) die("killed from outside while parsing (out of memory?)", paths[index]);
    const char *failure = WTERMSIG(status) == SIGALRM ? "timeout" : "crash";
    if (stage == IN_OLD) {
      retry[id].index = index;
      retry[id].failure = failure;
      pids[id] = start_worker(id, index, failure);
    } else {
      report(index, retry[id].index == index ? retry[id].failure : "ok", failure, true);
      atomic_fetch_add(&shared->compared, 1);
      pids[id] = start_worker(id, -1, NULL);
    }
  }
  printf("done %ld %ld %ld %ld\n", atomic_load(&shared->compared), atomic_load(&shared->old_errors),
    atomic_load(&shared->new_errors), atomic_load(&shared->bytes));
  return 0;
}

static void print_type(const char *type) {
  for (; *type; type++) {
    if (*type == '\n') fputs("\\n", stdout);
    else if (*type == '\t') fputs("\\t", stdout);
    else if (*type == '\\') fputs("\\\\", stdout);
    else putchar(*type);
  }
  putchar('\n');
}

static void dump_tree(const TSTree *tree) {
  TSTreeCursor cursor = ts_tree_cursor_new(ts_tree_root_node(tree));
  for (int depth = 0;;) {
    TSNode node = ts_tree_cursor_current_node(&cursor);
    const char *field = ts_tree_cursor_current_field_name(&cursor);
    printf("%d\t%d\t%d\t%u\t%u\t%s\t", depth, ts_node_is_named(node), ts_node_is_missing(node),
      ts_node_start_byte(node), ts_node_end_byte(node), field ? field : "");
    print_type(ts_node_type(node));
    if (ts_tree_cursor_goto_first_child(&cursor)) {
      depth++;
      continue;
    }
    while (!ts_tree_cursor_goto_next_sibling(&cursor)) {
      if (!ts_tree_cursor_goto_parent(&cursor)) {
        ts_tree_cursor_delete(&cursor);
        return;
      }
      depth--;
    }
  }
}

static int dump(const char *path) {
  uint32_t length;
  char *text = read_file(path, &length);
  if (!text) die("cannot read", path);
  for (int i = 0; i < 2; i++) {
    TSParser *parser = new_parser(languages[i]);
    TSTree *tree = parse(parser, text, length);
    if (i) puts("--");
    dump_tree(tree);
    ts_tree_delete(tree);
    ts_parser_delete(parser);
  }
  free(text);
  return fflush(stdout) == 0 ? 0 : 2;
}

int main(int argc, char **argv) {
  if (argc != 7) die("usage", "compare|dump OLD.so NEW.so SYMBOL TIMEOUT JOBS|FILE");
  // no core dump and no crash handler, in the workers too: a crash is an expected result here
  prctl(PR_SET_DUMPABLE, 0);
  languages[0] = load(argv[2], argv[4]);
  languages[1] = load(argv[3], argv[4]);
  timeout_s = (unsigned)atoi(argv[5]);
  if (timeout_s < 1) die("TIMEOUT", "must be at least 1 second");
  if (strcmp(argv[1], "dump") == 0) return dump(argv[6]);
  if (strcmp(argv[1], "compare") != 0) die("usage", "compare or dump");
  int jobs = atoi(argv[6]);
  if (jobs < 1 || jobs > MAX_JOBS) die("JOBS", "must be 1 to 64");
  return compare(jobs);
}
