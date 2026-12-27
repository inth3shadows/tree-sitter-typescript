// treecmp A.so B.so symbol jobs < list : parse every file with both grammars, walk both trees in lockstep.
#define _GNU_SOURCE
#include <tree_sitter/api.h>
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/wait.h>
#include <sys/mman.h>
#include <stdatomic.h>
static const TSLanguage *load(const char *so,const char *sym){void *h=dlopen(so,RTLD_NOW|RTLD_LOCAL);if(!h){fprintf(stderr,"%s\n",dlerror());exit(2);}const TSLanguage*(*f)(void)=dlsym(h,sym);if(!f)exit(2);return f();}
static char *slurp(const char *p,uint32_t *n){FILE *f=fopen(p,"rb");if(!f)return 0;fseek(f,0,SEEK_END);long l=ftell(f);rewind(f);char *b=malloc(l+1);*n=fread(b,1,l,f);fclose(f);return b;}

static int same(TSTree *ta,TSTree *tb){TSTreeCursor x=ts_tree_cursor_new(ts_tree_root_node(ta)),y=ts_tree_cursor_new(ts_tree_root_node(tb));int ok=1;for(;;){TSNode m=ts_tree_cursor_current_node(&x),n=ts_tree_cursor_current_node(&y);
 if(ts_node_start_byte(m)!=ts_node_start_byte(n)||ts_node_end_byte(m)!=ts_node_end_byte(n)||ts_node_is_named(m)!=ts_node_is_named(n)||ts_node_is_missing(m)!=ts_node_is_missing(n)||strcmp(ts_node_type(m),ts_node_type(n))){ok=0;break;}
 const char *f=ts_tree_cursor_current_field_name(&x),*g=ts_tree_cursor_current_field_name(&y);if((!f)!=(!g)||(f&&strcmp(f,g))){ok=0;break;}
 int p=ts_tree_cursor_goto_first_child(&x),q=ts_tree_cursor_goto_first_child(&y);if(p!=q){ok=0;break;}if(p)continue;int end=0;
 for(;;){p=ts_tree_cursor_goto_next_sibling(&x);q=ts_tree_cursor_goto_next_sibling(&y);if(p!=q){ok=0;end=1;break;}if(p)break;p=ts_tree_cursor_goto_parent(&x);q=ts_tree_cursor_goto_parent(&y);if(p!=q){ok=0;end=1;break;}if(!p){end=1;break;}}
 if(end)break;}ts_tree_cursor_delete(&x);ts_tree_cursor_delete(&y);return ok;}
int main(int c,char **v){if(c<5)return 2;const TSLanguage *a=load(v[1],v[3]),*b=load(v[2],v[3]);int J=atoi(v[4]);size_t cap=1<<20,n=0;char **L=malloc(cap*sizeof*L);char *l=0;size_t z=0;ssize_t k;while((k=getline(&l,&z,stdin))>0){if(l[k-1]=='\n')l[k-1]=0;if(n==cap)L=realloc(L,(cap*=2)*sizeof*L);L[n++]=strdup(l);}
 atomic_long *g=mmap(0,64*sizeof*g,PROT_READ|PROT_WRITE,MAP_SHARED|MAP_ANONYMOUS,-1,0);
 for(int j=0;j<J;j++)if(!fork()){TSParser *p=ts_parser_new(),*q=ts_parser_new();if(!ts_parser_set_language(p,a)||!ts_parser_set_language(q,b))_exit(3);long i;while((i=atomic_fetch_add(&g[0],1))<(long)n){uint32_t s;char *t=slurp(L[i],&s);if(!t){atomic_fetch_add(&g[6],1);continue;}ts_parser_reset(p);ts_parser_reset(q);TSTree *x=ts_parser_parse_string(p,0,t,s),*y=ts_parser_parse_string(q,0,t,s);int e=ts_node_has_error(ts_tree_root_node(x)),f=ts_node_has_error(ts_tree_root_node(y));atomic_fetch_add(&g[1],1);atomic_fetch_add(&g[2],e);atomic_fetch_add(&g[3],f);atomic_fetch_add(&g[7],s);if(!same(x,y)){atomic_fetch_add(&g[4],1);if(f&&!e)atomic_fetch_add(&g[5],1);char o[4200];int w=snprintf(o,sizeof o,"%s -> %s %s\n",e?"ERR":"ok",f?"ERR":"ok",L[i]);if(write(1,o,w)<0)_exit(4);}ts_tree_delete(x);ts_tree_delete(y);free(t);}_exit(0);}
 int bad=0,st;while(wait(&st)>0)if(st)bad=1;printf("files %ld (%ld MB, unread %ld) changed %ld newErr %ld ERROR files %ld -> %ld%s\n",(long)g[1],(long)g[7]>>20,(long)g[6],(long)g[4],(long)g[5],(long)g[2],(long)g[3],bad?" WORKER FAILED":"");return bad?2:0;}
