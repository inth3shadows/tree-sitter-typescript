package tree_sitter_typescript_test

import (
	"testing"
	"unsafe"

	tree_sitter "github.com/tree-sitter/go-tree-sitter"
	tree_sitter_typescript "github.com/tree-sitter/tree-sitter-typescript/bindings/go"
)

// Setting the language fails when the runtime does not support the parser's
// ABI version, which loading alone does not check; the parse checks the tree.
func parse(t *testing.T, lang unsafe.Pointer, source string) {
	t.Helper()
	parser := tree_sitter.NewParser()
	defer parser.Close()
	if err := parser.SetLanguage(tree_sitter.NewLanguage(lang)); err != nil {
		t.Fatalf("SetLanguage: %v", err)
	}
	tree := parser.Parse([]byte(source), nil)
	defer tree.Close()
	if root := tree.RootNode(); root.HasError() {
		t.Errorf("unexpected ERROR in %q: %s", source, root.ToSexp())
	}
}

func TestCanParseTypescript(t *testing.T) {
	parse(t, tree_sitter_typescript.LanguageTypescript(), "let a = <string>x;")
}

func TestCanParseTSX(t *testing.T) {
	parse(t, tree_sitter_typescript.LanguageTSX(), "let a = <div>{x}</div>;")
}
