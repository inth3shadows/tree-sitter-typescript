const JavaScript = require('tree-sitter-javascript/grammar');

// Keywords a tuple label may be (`[symbol: string]`, `[readonly: T]`). Each already
// lexes as a keyword where a type starts, so accepting it as a label changes nothing
// else. Not every such word is here: void, null, undefined, this, typeof, infer,
// unique, true, false, import and abstract still fail as labels. And a contextual
// keyword that lexes as an identifier there (type, get, declare...) must NOT be
// listed: that would make `[type]` (a type named type) fail.
const TUPLE_LABEL_KEYWORDS = [
  'any', 'number', 'boolean', 'string', 'symbol', 'object', 'never', 'unknown',
  'readonly', 'new', 'keyof', 'infer', 'abstract', 'typeof',
];

// Words a function type's parameter may be named (`(get) => T`), so after `(` in a type
// they lex as keywords.
const PAREN_KEYWORD_NAMES = [
  'type', 'get', 'set', 'async', 'static', 'let', 'await', 'yield', 'declare', 'module',
  'namespace', 'override', 'public', 'private', 'protected', 'using',
];

// The PAREN_KEYWORD_NAMES a type name and a tuple label take: `(get)`, `([type: string])`.
// Once a type may start with one of them, it lexes as a keyword wherever a type starts,
// so every type-name position takes them (and a tuple label takes only these, or `[await]`
// would stop being a type). Left out: await and yield (they conflict with await and yield
// expressions in `<(`) and async (in TSX, `a < async <T,` is also an async arrow's type
// parameters, so `async<T>` could not stay a generic type).
const PAREN_TYPE_NAMES = PAREN_KEYWORD_NAMES.filter((k) => !['await', 'yield', 'async'].includes(k));

// The tuple label keywords that a rest_pattern does not already take after `...`.
const REST_LABEL_KEYWORDS = ['never', 'unknown', 'keyof', 'infer', 'typeof'];

// Predefined types that tsc's parseKeywordAndNoDot reads as a name when `.` follows
// (`string.X`), and that stay names where only a type name may stand
// (`interface I extends object {}`, `import('m').string`).
const TYPE_KEYWORD_NAMES = ['any', 'number', 'boolean', 'string', 'symbol', 'object', 'unknown', 'never'];

// Keywords a mapped type's key may be named (`[namespace in K]`, #146), besides `type`. Left
// out: await and yield, which also start an expression, so the computed name would be lost.
const MAPPED_KEY_KEYWORDS = [
  ...PAREN_KEYWORD_NAMES.filter((k) => !['type', 'await', 'yield'].includes(k)),
  'abstract', 'readonly',
];

module.exports = function defineGrammar(dialect) {
  return grammar(JavaScript, {
    name: dialect,

    externals: ($, previous) => previous.concat([
      $._function_signature_automatic_semicolon,
      $.__error_recovery,
      // never produced. It is valid only between a member's
      // name and its signature, so the scanner can tell that a `<` or `(` on
      // the next line continues that member (tsc reads `find\n<T>(id): T` as
      // one method) rather than starting a call signature.
      $._member_signature_marker,
      // never produced. It is valid only where a class or object-type member
      // ends, so the scanner knows a member named `in` may start on the next
      // line (and not in a `for (var k\n in o)` header, where `in` is the operator).
      $._member_end_marker,
      // never produced. Valid right after `new` and a statement-level `export`,
      // where tsc continues the construct across any line break.
      $._no_asi_marker,
      // never produced. Valid right after `let`: tsc continues the declaration
      // across a line break only before a binding identifier, `[` or `{`.
      $._let_marker,
      // never produced. Valid right after a class or interface member's `static`:
      // tsc continues the member before a property name.
      $._modifier_marker,
      // never produced. Valid right after an export clause, so the scanner lets
      // `from` on the next line continue the statement.
      $._from_marker,
      // never produced. Valid right after a member's `get` or `set` (also `abstract
      // get`/`set`): as `_modifier_marker`, but `*` on the next line starts a new
      // member (tsc's canFollowGetOrSetKeyword does not take `*`).
      $._accessor_marker,
      // never produced. Valid after an object-type member that may be the last one,
      // so the scanner knows a `}` closes an object type (whose last member needs
      // no semicolon), not a class body (whose last field does).
      $._type_member_end_marker,
      // `global` at a statement start when `{` follows: a global augmentation.
      $._global_keyword,
      // `asserts` in a return type only when an identifier or keyword follows on
      // the same line, as in tsc; otherwise `asserts` is an identifier (#87).
      $._asserts_keyword,
      // `<` that opens type arguments where `<<` would lex as a shift: produced
      // only before a generic function type, as in `f<<T>(x: T) => T>()` (#62).
      $._type_arguments_lt,
      // never produced. Valid before an object pattern's `}`, so the scanner runs
      // its `=>` lookahead for a function type's pattern parameter (#47) only
      // where a pattern can stand, not after every object type.
      $._pattern_end_marker,
      // `await` naming a parameter (#126): produced only when the `)` that closes
      // the list is followed by `=>`, `{` or `:`, so an `await` with no operand in
      // parentheses (`(await)`, `f((await, 1))`) stays an await expression.
      $._await_name,
      // never produced. Valid between a namespace's name and its body, so a `{`
      // on the next line opens the body (tsc reads `namespace A\n{}` as one
      // declaration) instead of ending the statement (#137).
      $._namespace_body_marker,
      // A run of U+0000 in a quoted string (#128). tree-sitter's own lexer cannot match
      // that character, which it uses for the end of the input.
      $._string_nul,
    ], dialect === 'tsx' ? [$._jsx_string_marker] : []),

    supertypes: ($, previous) => previous.concat([
      $.type,
      $.primary_type,
    ]),

    precedences: ($, previous) => previous.concat([
      // `=> {` starts a body, as statement_block outranks 'object' in JavaScript; where a
      // `function` may be a declaration or an expression (`export default`), the
      // declaration's body wins, as 'declaration' outranks 'literal' (#115)
      [$.statement_block, $._method_body, 'object'],
      [
        // 'member' ranks above this row, as in JavaScript's ladder. It makes a
        // postfix `!` bind before a type assertion, `<T>x!` is `<T>(x!)` (#98), and
        // also ranks member_expression and the `?.` call above instantiation,
        // type assertions and await; 'nested_type' (nested_type_identifier)
        // ranks just below 'member' and above the rest (#102).
        'member',
        'nested_type',
        'call',
        'instantiation',
        'unary',
        $.await_expression,
        $.arrow_function,
      ],
      [
        'extends',
        'instantiation',
      ],
      // `x as string.X` casts to the qualified name, as `x as a.b` does (#102, #125).
      ['nested_type', $.predefined_type],
      [
        $.readonly_type,
        $.intersection_type,
        $.union_type,
        $.conditional_type,
        $.function_type,
        $.constructor_type,
        'binary_relation',
        $.type_predicate,
      ],
      [$.mapped_type_clause, $.primary_expression],
      ['unary_void', $.expression],
      [$.extends_clause, $.primary_expression],
      ['unary', 'assign'],
      ['declaration', $.expression],
      [$.predefined_type, $.unary_expression],
      [$.type, $.flow_maybe_type],
      [$.tuple_type, $.array_type, $.pattern, $.type],
      [$.readonly_type, $.pattern],
      [$.readonly_type, $.primary_expression],
      [$.subscript_expression, $.expression],
      [$.type_query, $._type_query_subscript_expression],
      [$.nested_type_identifier, $.generic_type, $.primary_type, $.lookup_type, $.index_type_query, $.type],
      [$.as_expression, $.satisfies_expression, $.primary_type],
      [$.decorator_call_expression, $.decorator],
      [$.literal_type, $.pattern],
      [$.new_expression, $.primary_expression],
      [$.new_expression, $._property_name],
      // `new new A().b()` constructs `(new A()).b`, but in `new new A()()` the second
      // arguments belong to the outer `new`, not to a call of `new A()`.
      // Two rows: call_expression and expression must stay unranked, or `a < b` breaks.
      ['member', 'template_call', $._nested_new_expression, $.call_expression],
      [$._nested_new_expression, $.expression],
      [$.meta_property, $.primary_expression],
      [$.construct_signature, $._property_name],
    ]),

    conflicts: ($, previous) => previous.concat([
      // `{ [set in`: a mapped type's key or a computed name (`{ [set in k](): void }`),
      // decided by the rest of the braces (#146).
      [$.primary_expression, $._keyword_mapped_type_clause],
      // Class members share one modifier list (_class_member_modifiers), so after
      // `static readonly` the member kind is decided by what follows the name.
      [$.public_field_definition, $._class_method_signature, $.abstract_method_signature, $._class_method_definition, $._class_index_signature],
      // `(public`, `(override`: a parameter's modifier (`(public x) => …`) or an expression
      // (`(public(x))`), decided by what follows.
      [$.primary_expression, $.accessibility_modifier],
      [$.primary_expression, $.override_modifier],
      // `<(public<`, `<(override<`: a keyword type name (PAREN_TYPE_NAMES) in type
      // arguments, a parameter modifier, or an expression in a comparison.
      [$.primary_expression, $.override_modifier, $.primary_type],
      [$.primary_expression, $.accessibility_modifier, $.primary_type],
      [$.primary_expression, $.override_modifier, $.generic_type],
      [$.primary_expression, $.accessibility_modifier, $.generic_type],
      // `(yield,`: a parameter named `yield` or a yield expression with no operand,
      // decided by `=>` or the parameter's type (#126). `(await)` needs no entry: an
      // await expression can't end before `)`.
      [$.yield_expression, $._parameter_name],
      // `extends await {`: a base class named `await` or an await expression (#126)
      [$.await_expression, $._extends_clause_single],
      // `import type from …`, `import defer from …`: a modifier or the default import's
      // name, decided by the next token, as in tsc (#122)
      [$.import_statement, $._import_identifier],
      [$.import_statement, $._import_identifier, $.import_alias],
      // A tuple label that is also a predefined type: `[any?: T]` vs `[any?]`;
      // the token after `?` decides.
      [$.optional_tuple_parameter, $.predefined_type],
      // `<in out>` (modifier `in`, parameter named `out`)
      // vs `<in out T>`; the token after `out` decides.
      [$.variance],
      [$.call_expression, $.instantiation_expression, $.binary_expression],
      [$.call_expression, $.instantiation_expression, $.binary_expression, $.unary_expression],
      [$.call_expression, $.instantiation_expression, $.binary_expression, $.update_expression],
      [$.call_expression, $.instantiation_expression, $.binary_expression, $.await_expression],
      // A generic call on a primary callee forks against every reading that first
      // reduces the callee to an expression; dynamic precedence picks (#77).
      [$.expression, $.call_expression],

      // This appears to be necessary to parse a parenthesized class expression
      [$.class],

      [$.nested_identifier, $.nested_type_identifier, $.primary_expression],

      [$._call_signature, $.function_type],
      // `(number) => T` (a parameter named `number`) vs the parenthesized type
      // `(number)`: `=>` decides, as in tsc's lookahead (#125).
      [$.pattern, $.predefined_type],
      // The same for `(unknown) => T` vs `(unknown)` (#146).
      [$._keyword_required_parameter, $.predefined_type],
      [$.infer_type],
      [$.primary_expression, $.pattern, $.predefined_type],
      // `f<(string.X)>(y)` vs `f < (string.x)`: the comparison reading forks (#125).
      [$.primary_expression, $.nested_type_identifier, $._type_keyword_nested_identifier],
      [$._call_signature, $.constructor_type],

      [$.primary_expression, $._parameter_name],
      [$.primary_expression, $._parameter_name, $.primary_type],
      [$.primary_expression, $.literal_type],
      [$.primary_expression, $._number],
      [$.primary_expression, $.literal_type, $.rest_pattern],
      [$.primary_expression, $.predefined_type, $.rest_pattern],
      [$.primary_expression, $.primary_type],
      [$.primary_expression, $.generic_type],
      [$.primary_expression, $.predefined_type],
      // `typeof name["x"]` can be a lookup type or a runtime operand of
      // comparisons; a following `.property` rules out the type branch.
      [$.type_query, $.primary_expression],
      [$._type_query_member_expression, $.type_query],
      [$._type_query_instantiation_expression, $.type_query],
      [$._type_query_member_expression, $.primary_expression],
      [$._type_query_instantiation_expression, $.primary_expression],
      [$.primary_expression, $.pattern, $.primary_type],
      [$._parameter_name, $.primary_type],
      [$.pattern, $.primary_type],

      [$.optional_tuple_parameter, $.primary_type],
      [$.rest_pattern, $.primary_type, $.primary_expression],

      [$.object, $.object_type],
      [$.object, $.object_pattern, $.object_type],
      [$.object, $.object_pattern, $._property_name],
      [$.object_pattern, $.object_type],

      [$.array, $.tuple_type],
      [$.array, $.array_pattern, $.tuple_type],
      [$.array_pattern, $.tuple_type],

      [$.template_literal_type, $.template_string],

      // `import('m'` starts a runtime call or an import type wherever an
      // expression and a type can both start: after `(` in a type, which may
      // open a parenthesized type or a function type's parameters
      // (`(import("m").A)[]` vs `(p) => R`), and in `f<typeof import('m')>()`
      // vs `a < typeof import('m')`. The parser keeps both until one fails.
      [$.primary_expression, $.import_type],

      // `using` followed by a name declares, but `using` is also an identifier:
      // `using as = f()` vs `using as T` (#57, #69).
      [$.primary_expression, $.using_declaration],
      // `for (using as of y)` declares `as`. `for (using as T;;)` reads `using as T`
      // as a cast, though tsc declares `as` there and errors (known limit).
      [$._for_header, $.primary_expression, $.using_declaration],
    ]).concat(
      dialect === 'typescript' ? [
        [$.primary_type, $.type_parameter],
      ] : [
        [$.jsx_opening_element, $.type_parameter],
        [$.jsx_namespace_name, $.primary_type],
      ],
    ),

    inline: ($, previous) => previous
      .filter((rule) => ![
        '_formal_parameter',
        '_call_signature',
      ].includes(rule.name))
      .concat([
        $._type_identifier,
        $._type_query_identifier,
        $._jsx_start_opening_element,
      ]),

    rules: {
      // The field modifier competes with class member names, but the keyword
      // must not steal identifiers from types, expressions or object shorthand.
      _class_member_name: $ => choice(
        $._property_name,
        alias('accessor', $.property_identifier),
      ),

      public_field_definition: $ => seq(
        repeat(field('decorator', $.decorator)),
        optional($._class_member_modifiers),
        field('name', $._class_member_name),
        optional(choice('?', '!')),
        field('type', optional($.type_annotation)),
        optional($._initializer),
      ),

      // override original catch_clause, add optional type annotation
      catch_clause: $ => seq(
        'catch',
        optional(
          seq(
            '(',
            field(
              'parameter',
              choice($.identifier, $._destructuring_pattern),
            ),
            optional(
              // only types that resolve to 'any' or 'unknown' are supported
              // by the language but it's simpler to accept any type here.
              field('type', $.type_annotation),
            ),
            ')',
          ),
        ),
        field('body', $.statement_block),
      ),

      call_expression: $ => choice(
        prec('call', seq(
          field('function', choice($.expression, $.import)),
          field('arguments', $.arguments),
        )),
        // A generic call, f<T>(x), or a tagged template with type arguments,
        // sql<{ id: number }>`SELECT ...`. Each is ambiguous with `<` / `>`
        // comparisons, and with an operator taking the callee, `(await f)<T>(x)` for
        // `await f<T>(x)`; the GLR parse keeps every reading. tsc takes the call
        // whenever the type arguments parse, so a primary (or `new`) callee carries
        // dynamic precedence 1 and wins over both (#77). It has no static precedence
        // before its arguments, or the call would statically shift past the
        // `primary_expression -> expression` reduce that the other readings need.
        // Any other callee keeps the static precedence that decides `new`,
        // `extends` and type positions.
        ...[$.arguments, $.template_string].flatMap((args) => [
          prec.dynamic(1, seq(
            field('function', choice($.primary_expression, $.new_expression, $.import)),
            field('type_arguments', $.type_arguments),
            prec('call', field('arguments', args)),
          )),
          prec('call', seq(
            field('function', $.expression),
            field('type_arguments', $.type_arguments),
            field('arguments', args),
          )),
        ]),
        prec('template_call', seq(
          field('function', choice($.primary_expression, $.new_expression)),
          field('arguments', $.template_string),
        )),
        prec('member', seq(
          field('function', $.primary_expression),
          '?.',
          field('type_arguments', optional($.type_arguments)),
          field('arguments', $.arguments),
        )),
      ),

      new_expression: $ => prec.right('new', seq(
        'new',
        optional($._no_asi_marker),
        field('constructor', choice($.primary_expression, $._nested_new_expression)),
        field('type_arguments', optional($.type_arguments)),
        field('arguments', optional($.arguments)),
      )),

      // The constructor of `new new A()()`. Its own rule, so that the precedences can tell
      // it from the `new A()` that starts `new A().b`.
      _nested_new_expression: $ => $.new_expression,

      // The JavaScript rules, plus a `new` expression as the object. JavaScript reaches it
      // through `expression`, which `new new A().b` cannot, as the inner `new A()` may also
      // be the whole constructor.
      member_expression: $ => prec('member', seq(
        field('object', choice($.expression, $.primary_expression, $.new_expression, $.import)),
        choice('.', field('optional_chain', $.optional_chain)),
        field('property', choice(
          $.private_property_identifier,
          alias($.identifier, $.property_identifier),
        )),
      )),

      subscript_expression: $ => prec.right('member', seq(
        field('object', choice($.expression, $.primary_expression, $.new_expression)),
        optional(field('optional_chain', $.optional_chain)),
        '[', field('index', $._expressions), ']',
      )),

      // `using x = …` declares only when a binding follows `using` on the same line
      // (tsc's isUsingDeclaration); elsewhere `using` is an ordinary identifier (#57).
      // A line break after `using` ends the statement by automatic semicolon insertion
      // (`using⏎x = 1` is two statements). The shape is tree-sitter-javascript's
      // using_declaration (v0.25), with TypeScript's annotation and `x!` (#69).
      using_declaration: $ => seq(
        usingKind(),
        alias($._using_declarator, $.variable_declarator),
        repeat(seq(',', alias($._using_next_declarator, $.variable_declarator))),
        $._semicolon,
      ),

      // variable_declarator with the names tsc allows after `using`. The first has no
      // array pattern (`using [a] = b` assigns to `using[a]`); later ones may have one.
      // `!` follows only an identifier, with or without a type or initializer.
      _using_declarator: $ => usingDeclarator($, $.object_pattern),
      _using_next_declarator: $ => usingDeclarator($, $._destructuring_pattern),

      // A binding identifier after `using`. A keyword the parser cannot shift here
      // (`type`, `let`, `new`) is read as an identifier, as after `let`. `of` is
      // added where it cannot be the for-of operator.
      _using_name: $ => choice($._binding_identifier, $.undefined),

      _augmented_assignment_lhs: ($, previous) => choice(previous, $.non_null_expression),

      _lhs_expression: ($, previous) => choice(previous, $.non_null_expression),

      primary_expression: ($, previous) => choice(
        previous,
        $.non_null_expression,
      ),

      // If the dialect is regular typescript, we exclude JSX expressions and
      // include type assertions. If the dialect is TSX, we do the opposite.
      expression: ($, previous) => {
        const choices = [
          $.as_expression,
          $.satisfies_expression,
          $.instantiation_expression,
          $.internal_module,
        ];

        if (dialect === 'typescript') {
          choices.push($.type_assertion);
          choices.push(...previous.members.filter((member) =>
            member.name !== '_jsx_element',
          ));
        } else if (dialect === 'tsx') {
          choices.push(...previous.members);
        } else {
          throw new Error(`Unknown dialect ${dialect}`);
        }

        return choice(...choices);
      },

      _jsx_start_opening_element: $ => seq(
        '<',
        optional(
          seq(
            choice(
              field('name', choice(
                $._jsx_identifier,
                $.jsx_namespace_name,
              )),
              field('name', alias($._jsx_this_namespace_name, $.jsx_namespace_name)),
              seq(
                field('name', choice(
                  $.identifier,
                  $.this,
                  alias($.nested_identifier, $.member_expression),
                  alias($._jsx_this_member, $.member_expression),
                )),
                field('type_arguments', optional($.type_arguments)),
              ),
            ),
            repeat(field('attribute', $._jsx_attribute)),
          ),
        ),
      ),

      _jsx_element_name: ($, previous) => choice(
        previous,
        $.this,
        alias($._jsx_this_member, $.member_expression),
        alias($._jsx_this_namespace_name, $.jsx_namespace_name),
      ),

      // `this.a` in `<this.a.B />`: `this` is the keyword, as in tsc. It is only
      // valid first in a tag name, so `<a.this />` and `<x this />` keep it a name.
      _jsx_this_member: $ => prec('member', seq(
        field('object', choice($.this, alias($._jsx_this_member, $.member_expression))),
        '.',
        field('property', alias($.identifier, $.property_identifier)),
      )),

      // `<this:a />`: a namespace, where tsc reads `this` as an identifier.
      _jsx_this_namespace_name: $ => seq(alias($.this, $.identifier), ':', $._jsx_identifier),

      // This rule is only referenced by expression when the dialect is 'tsx'
      jsx_opening_element: $ => prec.dynamic(-1, seq(
        $._jsx_start_opening_element,
        '>',
      )),

      // tsx only. See jsx_opening_element.
      jsx_self_closing_element: $ => prec.dynamic(-1, seq(
        $._jsx_start_opening_element,
        '/>',
      )),

      // The external text scanner stops at '&' so complete entities can keep
      // their own nodes. A shorter literal fallback handles the other cases.
      _jsx_child: ($, previous) => choice(previous, alias('&', $.jsx_text)),

      _jsx_string: $ => choice(
        seq(
          '"',
          repeat(choice(
            ...(dialect === 'tsx' ? [$._jsx_string_marker] : []),
            alias($.unescaped_double_jsx_string_fragment, $.string_fragment),
            alias($._jsx_character_reference, $.html_character_reference),
            alias(token.immediate('&'), $.string_fragment),
          )),
          token.immediate('"'),
        ),
        seq(
          '\'',
          repeat(choice(
            ...(dialect === 'tsx' ? [$._jsx_string_marker] : []),
            alias($.unescaped_single_jsx_string_fragment, $.string_fragment),
            alias($._jsx_character_reference, $.html_character_reference),
            alias(token.immediate('&'), $.string_fragment),
          )),
          token.immediate('\''),
        ),
      ),

      // Match the inherited entity pattern, but make every quoted-string
      // content token and the closing quote immediate, so JavaScript comment
      // extras cannot run anywhere inside the attribute value.
      _jsx_character_reference: _ => token.immediate(/&(#([xX][0-9a-fA-F]{1,6}|[0-9]{1,5})|[A-Za-z]{1,30});/),

      // The JavaScript rule, plus raw U+0000 characters, which tsc accepts. Each run of them is
      // a string_fragment of its own.
      string: $ => choice(
        seq(
          '"',
          repeat(choice(
            alias($.unescaped_double_string_fragment, $.string_fragment),
            alias($._string_nul, $.string_fragment),
            $.escape_sequence,
          )),
          '"',
        ),
        seq(
          '\'',
          repeat(choice(
            alias($.unescaped_single_string_fragment, $.string_fragment),
            alias($._string_nul, $.string_fragment),
            $.escape_sequence,
          )),
          '\'',
        ),
      ),

      // End fragments before every ampersand. Looking one character past '&'
      // can let a longer comment token win after that speculative match fails.
      unescaped_double_jsx_string_fragment: _ => token.immediate(prec(1, /[^"&]+/)),
      unescaped_single_jsx_string_fragment: _ => token.immediate(prec(1, /[^'&]+/)),

      export_specifier: ($, previous) => specifier($, previous, $._module_export_name),

      // `import.defer("m")` (TypeScript 5.9) beside `import.meta` and `new.target`
      meta_property: _ => choice(seq('new', '.', 'target'), seq('import', '.', choice('meta', 'defer'))),

      // `type`, `defer` and `from` name a default import (`import type from from "m"`)
      _import_identifier: $ => choice($.identifier, keywordName($, 'type'), keywordName($, 'defer'), keywordName($, 'from')),

      import_specifier: ($, previous) => specifier($, previous, $.identifier),

      import_attribute: $ => seq(choice('with', 'assert'), $.object),

      // A re-export takes import attributes as an import does:
      // `export * from "./m.json" with { type: "json" }`.
      _from_clause_with_attributes: $ => seq($._from_clause, optional($.import_attribute)),

      import_clause: $ => choice(
        $.namespace_import,
        $.named_imports,
        seq(
          $._import_identifier,
          optional(seq(
            ',',
            choice(
              $.namespace_import,
              $.named_imports,
            ),
          )),
        ),
      ),

      // `import defer * as ns from "m"` (TypeScript 5.9): `defer` is the import phase, as
      // `type` is a modifier, unless it is the default import's name (`import defer from`)
      import_statement: $ => seq(
        'import',
        choice(
          seq(
            optional(choice('type', 'typeof')),
            choice(
              seq($.import_clause, $._from_clause),
              $.import_require_clause,
              field('source', $.string),
            ),
          ),
          // no `import defer a = require("m")`: tsc expects `from`
          seq('defer', choice(seq($.import_clause, $._from_clause), field('source', $.string))),
        ),
        optional($.import_attribute),
        $._semicolon,
      ),

      // The JavaScript rule, with markers so a line break after `export` or before
      // `from` does not end the statement (tsc reads both as one statement).
      export_statement: $ => choice(
        seq(
          'export',
          optional($._no_asi_marker),
          choice(
            seq('*', $._from_clause_with_attributes),
            seq($.namespace_export, $._from_clause_with_attributes),
            seq($.export_clause, choice($._from_clause_with_attributes, optional($._from_marker))),
          ),
          $._semicolon,
        ),
        seq(
          repeat(field('decorator', $.decorator)),
          'export',
          optional($._no_asi_marker),
          choice(
            field('declaration', $.declaration),
            // `export import a = require("m")`, `export import x from "m"`: tsc's parser takes any
            // import after `export` (its checker rejects most), so the import_statement is the same
            field('declaration', $.import_statement),
            seq(
              'default',
              choice(
                field('declaration', $.declaration),
                field('declaration', alias($._default_function_signature, $.function_signature)),
                field('value', alias($._default_abstract_class, $.class)),
                seq(
                  field('value', $.expression),
                  $._semicolon,
                ),
              ),
            ),
          ),
        ),
        seq(
          'export',
          'type',
          $.export_clause,
          choice($._from_clause_with_attributes, optional($._from_marker)),
          $._semicolon,
        ),
        seq(
          'export',
          'type',
          '*',
          $._from_clause_with_attributes,
          $._semicolon,
        ),
        seq(
          'export',
          'type',
          $.namespace_export,
          $._from_clause_with_attributes,
          $._semicolon,
        ),
        seq('export', '=', $.expression, $._semicolon),
        seq('export', 'as', 'namespace', $.identifier, $._semicolon),
      ),

      // tsc parses a postfix `!` with member access, so it binds to the operand
      // before it: `a + b!` is `a + (b!)` and `!x!` is `!(x!)` (#98).
      non_null_expression: $ => prec.left('member', seq(
        choice($.expression, $.primary_expression, $.new_expression), '!',
      )),

      lexical_declaration: $ => seq(
        choice(seq(field('kind', 'let'), optional($._let_marker)), field('kind', 'const')),
        commaSep1($.variable_declarator),
        $._semicolon,
      ),

      variable_declarator: $ => choice(
        seq(
          field('name', choice($._binding_identifier, $._destructuring_pattern)),
          field('type', optional($.type_annotation)),
          optional($._initializer),
        ),
        prec('declaration', seq(
          field('name', $._binding_identifier),
          '!',
          field('type', $.type_annotation),
        )),
      ),

      // The name of a variable declarator or a for-in/of head. `as` and `satisfies`
      // are keyword tokens wherever `as T` or `satisfies T` may follow, which
      // includes right after `let` (`let as T`, with `let` as an identifier), and
      // accepting one in a single declaration position changes which states share a
      // lexer mode elsewhere (`for (var as of x)`), so all of these positions use
      // this rule: `let as = 1`, `let satisfies!: T`, `for (var as of x)`.
      _binding_identifier: $ => choice(
        $.identifier,
        keywordName($, 'as'),
        keywordName($, 'satisfies'),
      ),

      // The JavaScript rule, with a using declaration as the initializer (#69).
      for_statement: $ => seq(
        'for',
        '(',
        choice(
          field('initializer', choice($.lexical_declaration, $.variable_declaration, $.using_declaration)),
          seq(field('initializer', $._expressions), ';'),
          field('initializer', $.empty_statement),
        ),
        field('condition', choice(
          seq($._expressions, ';'),
          $.empty_statement,
        )),
        field('increment', optional($._expressions)),
        ')',
        field('body', $.statement),
      ),

      // The JavaScript rule, with _binding_identifier for the declared name.
      _for_header: $ => seq(
        '(',
        choice(
          field('left', choice(
            $._lhs_expression,
            $.parenthesized_expression,
          )),
          seq(
            field('kind', 'var'),
            field('left', choice(
              $._binding_identifier,
              $._destructuring_pattern,
            )),
            optional($._initializer),
          ),
          seq(
            field('kind', choice('let', 'const')),
            field('left', choice(
              $._binding_identifier,
              $._destructuring_pattern,
            )),
            optional($._automatic_semicolon),
          ),
          // `for (using x of y)`, `for (await using x of y)` (#69), shaped as in
          // tree-sitter-javascript v0.25. After a bare `using`, `of` is not a name:
          // `for (using of x)` iterates `x` with `using` as the left side. After
          // `await using` it is, as in tsc: `for (await using of of y)`.
          seq(
            field('kind', 'using'),
            field('left', choice($._using_name, $.object_pattern)),
          ),
          seq(
            field('kind', seq('await', 'using')),
            field('left', choice($._using_name, keywordName($, 'of'), $.object_pattern)),
          ),
        ),
        field('operator', choice('in', 'of')),
        field('right', $._expressions),
        ')',
      ),

      method_signature: $ => methodSignature($, $._property_name),

      _class_method_signature: $ => methodSignature($, $._class_member_name),

      abstract_method_signature: $ => seq(
        optional($.accessibility_modifier),
        'abstract',
        optional($.override_modifier),
        optional(choice(seq('get', optional($._accessor_marker)), seq('set', optional($._accessor_marker)), '*')),
        field('name', $._class_member_name),
        optional('?'),
        optional($._member_signature_marker),
        $._call_signature,
      ),

      parenthesized_expression: $ => seq(
        '(',
        choice(
          seq($.expression, field('type', optional($.type_annotation))),
          $.sequence_expression,
        ),
        ')',
      ),

      _formal_parameter: $ => choice(
        $.required_parameter,
        $.optional_parameter,
      ),

      function_signature: $ => seq(
        optional('async'),
        'function',
        optional('*'),
        field('name', $.identifier),
        $._call_signature,
        choice($._semicolon, $._function_signature_automatic_semicolon),
      ),

      // `export default function (a: T): R;`, which tsc --declaration emits for
      // every anonymous default-exported function.
      _default_function_signature: $ => seq(
        optional('async'),
        'function',
        optional('*'),
        $._call_signature,
        choice($._semicolon, $._function_signature_automatic_semicolon),
      ),

      decorator: $ => seq(
        '@',
        choice(
          $.identifier,
          alias($.decorator_member_expression, $.member_expression),
          alias($.decorator_call_expression, $.call_expression),
          // `@( Expression )`: any expression, as in the ES decorators grammar and tsc (#124)
          $.parenthesized_expression,
        ),
      ),

      decorator_call_expression: $ => prec('call', seq(
        field('function', choice(
          $.identifier,
          alias($.decorator_member_expression, $.member_expression),
        )),
        optional(field('type_arguments', $.type_arguments)),
        field('arguments', $.arguments),
      )),

      class_body: $ => seq(
        '{',
        repeat(choice(
          seq(
            repeat(field('decorator', $.decorator)),
            alias($._class_method_definition, $.method_definition),
            optional($._semicolon),
          ),
          // As it happens for functions, the semicolon insertion should not
          // happen if a block follows the closing paren, because then it's a
          // *definition*, not a declaration. Example:
          //     public foo()
          //     { <--- this brace made the method signature become a definition
          //     }
          // The same rule applies for functions and that's why we use
          // "_function_signature_automatic_semicolon".
          seq(alias($._class_method_signature, $.method_signature), choice($._function_signature_automatic_semicolon, ',')),
          $.class_static_block,
          seq(
            choice(
              $.abstract_method_signature,
              alias($._class_index_signature, $.index_signature),
              alias($._class_method_signature, $.method_signature),
              $.public_field_definition,
            ),
            choice(seq(optional($._member_end_marker), $._semicolon), ','),
          ),
          ';',
        )),
        '}',
      ),

      // Object-literal methods: no markers, so `{ get\n x }` as a block keeps ASI.
      method_definition: $ => prec.left(seq(
        methodSignature($, $._property_name, false),
        field('body', alias($._method_body, $.statement_block)),
      )),

      // Every modifier a class member can carry, in any order and repeated, as tsc's
      // parseModifiers reads them (its checker, not its parser, rejects a bad order).
      // One list instead of one sequence per legal order: about a quarter fewer parse
      // states. A class-only index signature uses it too, so `static readonly [`
      // stays one member (see _class_index_signature).
      _class_member_modifiers: $ => repeat1(choice(
        'declare', $.accessibility_modifier, seq('static', optional($._modifier_marker)),
        $.override_modifier, 'readonly', 'abstract', 'accessor',
      )),

      _class_method_definition: $ => prec.left(seq(
        methodSignature($, $._class_member_name),
        field('body', alias($._method_body, $.statement_block)),
      )),

      // The body of a method, a function or arrow expression, or a static block takes no
      // automatic semicolon after its `}`, which would pull a same-line comment after it
      // into the body (#115). The comment then belongs to what holds the body (class_body,
      // an object, a call's arguments, or the statement). tree-sitter-javascript 0.23.1
      // agrees for methods, static blocks and object or class-field values, and keeps the
      // comment in the body elsewhere. A block that is itself a statement, or a function
      // declaration's body, keeps the automatic semicolon and the comment (#38).
      _method_body: $ => seq('{', repeat($.statement), '}'),

      // As tree-sitter-javascript's, with the body above.
      function_expression: $ => prec('literal', seq(
        optional('async'),
        'function',
        field('name', optional($.identifier)),
        $._call_signature,
        field('body', alias($._method_body, $.statement_block)),
      )),

      generator_function: $ => prec('literal', seq(
        optional('async'),
        'function',
        '*',
        field('name', optional($.identifier)),
        $._call_signature,
        field('body', alias($._method_body, $.statement_block)),
      )),

      arrow_function: $ => seq(
        optional('async'),
        choice(
          field('parameter', choice(
            alias($._reserved_identifier, $.identifier),
            $.identifier,
            keywordName($, 'await'),
            keywordName($, 'yield'),
          )),
          $._call_signature,
        ),
        '=>',
        field('body', choice(
          $.expression,
          alias($._method_body, $.statement_block),
        )),
      ),

      class_static_block: $ => seq(
        'static',
        optional($._automatic_semicolon),
        field('body', alias($._method_body, $.statement_block)),
      ),

      declaration: ($, previous) => choice(
        previous,
        $.using_declaration,
        $.function_signature,
        $.abstract_class_declaration,
        $.module,
        prec('declaration', $.internal_module),
        $.type_alias_declaration,
        $.enum_declaration,
        $.interface_declaration,
        $.import_alias,
        $.ambient_declaration,
      ),

      type_assertion: $ => prec.left('unary', seq(
        $.type_arguments,
        $.expression,
      )),

      // `as` and `satisfies` take tsc's relational precedence, JavaScript's
      // 'binary_relation' (#95): tighter than `==`, `&&`, `||` and `??`, looser
      // than `+` and `**`, and below `await` ('unary_void'), so `await x as T`
      // casts the awaited value (#92).
      as_expression: $ => prec.left('binary_relation', seq(
        $.expression,
        'as',
        choice('const', $.type),
      )),

      satisfies_expression: $ => prec.left('binary_relation', seq(
        $.expression,
        'satisfies',
        $.type,
      )),

      instantiation_expression: $ => prec('instantiation', seq(
        $.expression,
        field('type_arguments', $.type_arguments),
      )),

      class_heritage: $ => choice(
        seq($.extends_clause, optional($.implements_clause)),
        $.implements_clause,
      ),

      import_require_clause: $ => seq(
        $._import_identifier,
        '=',
        'require',
        '(',
        field('source', $.string),
        ')',
      ),

      extends_clause: $ => seq(
        'extends',
        commaSep1($._extends_clause_single),
      ),

      _extends_clause_single: $ => choice(
        prec('extends', seq(
          field('value', $.expression),
          field('type_arguments', optional($.type_arguments)),
        )),
        // a base class named `await` (#126); with type arguments it stays a type assertion
        field('value', keywordName($, 'await')),
      ),

      implements_clause: $ => seq(
        'implements',
        commaSep1($.type),
      ),

      ambient_declaration: $ => seq(
        'declare',
        choice(
          $.declaration,
          seq('global', $.statement_block),
          seq('module', '.', alias($.identifier, $.property_identifier), ':', $.type, $._semicolon),
        ),
      ),

      // A global augmentation needs no `declare` inside an ambient module
      // (`declare module "m" { global { ... } }`), and tsc parses one in any
      // statement position. The scanner produces the keyword only before `{`,
      // so `global` stays a plain identifier everywhere else. It is a
      // statement, not a declaration, so `export default global {}` stays an
      // error as in tsc.
      statement: ($, previous) => choice(
        previous,
        alias($._global_augmentation, $.ambient_declaration),
      ),

      _global_augmentation: $ => seq(alias($._global_keyword, 'global'), $.statement_block),

      class: $ => prec('literal', seq(
        repeat(field('decorator', $.decorator)),
        'class',
        field('name', optional($._type_identifier)),
        field('type_parameters', optional($.type_parameters)),
        optional($.class_heritage),
        field('body', $.class_body),
      )),

      abstract_class_declaration: $ => prec('declaration', seq(
        repeat(field('decorator', $.decorator)),
        'abstract',
        'class',
        field('name', $._type_identifier),
        field('type_parameters', optional($.type_parameters)),
        optional($.class_heritage),
        field('body', $.class_body),
      )),

      // `export default abstract class {}`, the only place an abstract class may have no name
      // (#142). The same node as `export default class {}`, but not an expression: as in tsc, it
      // ends at its `}`, so a `(` on the next line starts a new statement.
      _default_abstract_class: $ => prec('declaration', seq(
        repeat(field('decorator', $.decorator)),
        'abstract',
        'class',
        field('type_parameters', optional($.type_parameters)),
        optional($.class_heritage),
        field('body', $.class_body),
      )),

      class_declaration: $ => prec.left('declaration', seq(
        repeat(field('decorator', $.decorator)),
        'class',
        field('name', $._type_identifier),
        field('type_parameters', optional($.type_parameters)),
        optional($.class_heritage),
        field('body', $.class_body),
        optional($._automatic_semicolon),
      )),

      module: $ => seq(
        'module',
        $._module,
      ),

      internal_module: $ => seq(
        'namespace',
        $._module,
      ),

      _module: $ => prec.right(seq(
        field('name', choice($.string, $.identifier, $.nested_identifier)),
        // On .d.ts files "declare module foo" desugars to "declare module foo {}",
        // hence why it is optional here
        optional($._namespace_body_marker),
        field('body', optional($.statement_block)),
      )),

      import_alias: $ => seq(
        'import',
        optional('type'),
        $._import_identifier,
        '=',
        choice($.identifier, $.nested_identifier),
        $._semicolon,
      ),

      // 'nested_type' sits just below 'member', which nested_identifier has:
      // after `x as a.b`, a `.` continues the qualified name instead of ending
      // the type, so `x as a.b.C` casts to `a.b.C`, as in tsc, not
      // `(x as a.b).C` (#102). This replaces a declared conflict between the
      // two, which forked here and let the wrong reading win.
      // A predefined type's name followed by `.` is a namespace, as in tsc's
      // parseKeywordAndNoDot: `string.X` is a qualified name (#125).
      nested_type_identifier: $ => prec('nested_type', seq(
        field('module', choice(
          $.identifier,
          ...TYPE_KEYWORD_NAMES.map((k) => keywordName($, k)),
          ...PAREN_TYPE_NAMES.map((k) => keywordName($, k)),
          $.nested_identifier,
          alias($._type_keyword_nested_identifier, $.nested_identifier),
        )),
        '.',
        field('name', $._type_identifier),
      )),

      // `string.a` in `string.a.X`: the first part of a longer qualified type name.
      _type_keyword_nested_identifier: $ => prec('member', seq(
        field('object', choice(
          ...TYPE_KEYWORD_NAMES.map((k) => keywordName($, k)),
          // These lex as keywords wherever a type may start: `module.a.B`.
          ...PAREN_TYPE_NAMES.map((k) => keywordName($, k)),
          alias($._type_keyword_nested_identifier, $.member_expression),
        )),
        '.',
        field('property', alias($.identifier, $.property_identifier)),
      )),

      interface_declaration: $ => seq(
        'interface',
        field('name', $._type_identifier),
        field('type_parameters', optional($.type_parameters)),
        optional($.extends_type_clause),
        field('body', alias($.object_type, $.interface_body)),
      ),

      extends_type_clause: $ => seq(
        'extends',
        commaSep1(field('type', choice(
          $._type_identifier,
          ...typeKeywordNames($),
          ...PAREN_TYPE_NAMES.map((k) => alias(k, $.type_identifier)),
          $.nested_type_identifier,
          $.generic_type,
          alias($._type_keyword_generic_type, $.generic_type),
          $.import_type,
        ))),
      ),

      // `interface I extends object<T> {}`: tsc parses it (its checker rejects it).
      _type_keyword_generic_type: $ => seq(
        field('name', choice(...typeKeywordNames($))),
        field('type_arguments', $.type_arguments),
      ),

      enum_declaration: $ => seq(
        optional('const'),
        'enum',
        field('name', $.identifier),
        field('body', $.enum_body),
      ),

      enum_body: $ => seq(
        '{',
        optional(seq(
          sepBy1(',', choice(
            field('name', $._property_name),
            $.enum_assignment,
          )),
          optional(','),
        )),
        '}',
      ),

      enum_assignment: $ => seq(
        field('name', $._property_name),
        $._initializer,
      ),

      type_alias_declaration: $ => seq(
        'type',
        field('name', $._type_identifier),
        field('type_parameters', optional($.type_parameters)),
        '=',
        field('value', $.type),
        $._semicolon,
      ),

      // The dynamic precedence decides a parameter that also reads as an expression:
      // `constructor(public [x, y]: T)` is a modifier and a pattern, not `public[x, y]`. It
      // must outweigh the -1 of every `pattern` nested in that pattern.
      accessibility_modifier: _ => prec.dynamic(1000, choice(
        'public',
        'private',
        'protected',
      )),

      override_modifier: _ => prec.dynamic(1000, 'override'),

      // TypeScript 4.7 variance annotations on type parameters.
      // `in` marks a type parameter as contravariant, `out` as covariant,
      // and `in out` explicitly marks it as invariant.
      variance: _ => choice(
        seq('in', 'out'),
        'in',
        'out',
      ),

      required_parameter: $ => seq(
        $._parameter_name,
        field('type', optional($.type_annotation)),
        optional($._initializer),
      ),

      optional_parameter: $ => seq(
        $._parameter_name,
        '?',
        field('type', optional($.type_annotation)),
        optional($._initializer),
      ),

      _parameter_name: $ => seq(
        repeat(field('decorator', $.decorator)),
        optional($.accessibility_modifier),
        optional($.override_modifier),
        optional('readonly'),
        field('pattern', choice(
          $.pattern,
          $.this,
          // `await` and `yield` name a parameter outside async functions and
          // generators (#126). Only a parameter's own name: inside a nested pattern
          // `[await` is also an array expression, and taking it there hurt error
          // recovery for an `await` with no operand.
          alias($._await_name, $.identifier),
          keywordName($, 'yield'),
          alias($._keyword_rest_pattern, $.rest_pattern),
        )),
      ),

      _keyword_rest_pattern: $ => seq(
        '...',
        choice(alias($._await_name, $.identifier), keywordName($, 'yield')),
      ),

      // `-?:`, `+?:` and `?:` are separate tokens, as in tsc: bundled
      // declarations print `]? : T`.
      omitting_type_annotation: $ => seq('-', '?', ':', $.type),
      adding_type_annotation: $ => seq('+', '?', ':', $.type),
      opting_type_annotation: $ => seq('?', ':', $.type),
      type_annotation: $ => seq(
        ':',
        $.type,
      ),

      // An import type, as tsc's ImportType: `import('m')`, `import('m').A.B<T>`,
      // `import('m', { with: { 'resolution-mode': 'import' } }).A`. A runtime
      // `import('m')` stays a call_expression; `typeof import('m').c` is a
      // type_query around an import_type.
      import_type: $ => prec.right(seq(
        $.import,
        '(',
        field('source', choice($.string, $.template_literal_type)),
        optional(seq(',', field('attributes', $.object))),
        ')',
        // After `.` a PAREN_TYPE_NAMES word may start `module.X`, so it lexes as a
        // keyword: `import('x').type` takes it as the whole qualifier too.
        optional(seq('.', field('qualifier', choice(
          $._type_identifier,
          ...typeKeywordNames($),
          ...PAREN_TYPE_NAMES.map((k) => alias(k, $.type_identifier)),
          $.nested_type_identifier,
        )))),
        optional(field('type_arguments', $.type_arguments)),
      )),

      asserts: $ => seq(
        alias($._asserts_keyword, 'asserts'),
        choice($.type_predicate, $.identifier, ...PAREN_TYPE_NAMES.map((k) => keywordName($, k)), $.this),
      ),

      asserts_annotation: $ => seq(
        seq(':', $.asserts),
      ),

      type: $ => choice(
        $.primary_type,
        $.function_type,
        $.readonly_type,
        $.constructor_type,
        $.infer_type,
      ),

      // A tuple label may be a contextual keyword that also names a type:
      // [symbol: string], [string: number, number?: string].
      tuple_parameter: $ => seq(
        field('name', choice(
          $.identifier,
          ...TUPLE_LABEL_KEYWORDS.map((k) => keywordName($, k)),
          ...PAREN_TYPE_NAMES.map((k) => keywordName($, k)),
          $.rest_pattern,
          alias($._keyword_rest_label, $.rest_pattern),
        )),
        field('type', $.type_annotation),
      ),

      // [...infer: T[]]: a keyword label after `...` that rest_pattern does not take (it
      // takes the words in _reserved_identifier).
      _keyword_rest_label: $ => seq('...', choice(...REST_LABEL_KEYWORDS.map((k) => keywordName($, k)))),

      optional_tuple_parameter: $ => seq(
        field('name', choice(
          $.identifier,
          ...TUPLE_LABEL_KEYWORDS.map((k) => keywordName($, k)),
          ...PAREN_TYPE_NAMES.map((k) => keywordName($, k)),
        )),
        '?',
        field('type', $.type_annotation),
      ),

      optional_type: $ => seq($.type, '?'),
      rest_type: $ => seq('...', $.type),

      _tuple_type_member: $ => choice(
        alias($.tuple_parameter, $.required_parameter),
        alias($.optional_tuple_parameter, $.optional_parameter),
        $.optional_type,
        $.rest_type,
        $.type,
      ),

      constructor_type: $ => prec.left(seq(
        optional('abstract'),
        'new',
        field('type_parameters', optional($.type_parameters)),
        field('parameters', $.formal_parameters),
        '=>',
        field('type', choice($.type, $.asserts, $.type_predicate)),
      )),

      primary_type: $ => choice(
        $.parenthesized_type,
        $.predefined_type,
        $._type_identifier,
        ...PAREN_TYPE_NAMES.map((k) => alias(k, $.type_identifier)),
        $.nested_type_identifier,
        $.generic_type,
        $.object_type,
        alias($._keyword_mapped_type, $.object_type),
        $.array_type,
        $.tuple_type,
        $.flow_maybe_type,
        $.type_query,
        $.index_type_query,
        alias($.this, $.this_type),
        $.existential_type,
        $.literal_type,
        $.lookup_type,
        $.conditional_type,
        $.template_literal_type,
        $.intersection_type,
        $.union_type,
        'const',
        $.import_type,
      ),

      // A tagged template may contain escapes that are invalid elsewhere (ES2018), e.g.
      // String.raw`\usepackage` (upstream #353). JavaScript's escape_sequence rejects a
      // bare `\x` or `\u` (no hex digits after it), so template strings also take this
      // token, under the same node name. The longest match still gives `\x41` and `\u0041`
      // to escape_sequence. Template literal types take it too: tsc accepts `\u` in a
      // type template without substitutions, and in `f<`\u`>(1)` the type-argument reading
      // must survive as long as the comparison reading does (the two are a declared conflict).
      // Strings keep JavaScript's rule. A token cannot see the tag, so untagged templates,
      // and type templates with substitutions, accept the bare form though tsc rejects it.
      _template_bare_escape: _ => token.immediate(seq('\\', /[xu]/)),

      template_string: $ => seq(
        '`',
        repeat(choice(
          alias($._template_chars, $.string_fragment),
          $.escape_sequence,
          alias($._template_bare_escape, $.escape_sequence),
          $.template_substitution,
        )),
        '`',
      ),

      template_type: $ => seq('${', choice($.primary_type, $.infer_type), '}'),

      template_literal_type: $ => seq(
        '`',
        repeat(choice(
          alias($._template_chars, $.string_fragment),
          $.escape_sequence,
          alias($._template_bare_escape, $.escape_sequence),
          $.template_type,
        )),
        '`',
      ),

      // `infer U extends N` takes `extends N` as a constraint unless a `?` follows
      // where a conditional type may stand: `(infer U extends N ? A : B)` is a
      // conditional whose check type is `infer U`, as in tsc (#125). The two
      // readings fork at `extends`; the next `?` (or its absence) decides.
      infer_type: $ => choice(
        seq('infer', $._type_identifier),
        // Once taken, the constraint is as long as it can be (`infer U extends A | B`).
        prec.right(seq('infer', $._type_identifier, 'extends', $.type)),
      ),

      conditional_type: $ => prec.right(seq(
        field('left', $.type),
        'extends',
        field('right', $.type),
        '?',
        field('consequence', $.type),
        ':',
        field('alternative', $.type),
      )),

      generic_type: $ => prec('call', seq(
        field('name', choice(
          $._type_identifier,
          ...PAREN_TYPE_NAMES.map((k) => alias(k, $.type_identifier)),
          $.nested_type_identifier,
        )),
        field('type_arguments', $.type_arguments),
      )),

      type_predicate: $ => seq(
        field('name', choice(
          $.identifier,
          $.this,
          // Sometimes tree-sitter contextual lexing is not good enough to know
          // that 'object' in ':object is foo' is really an identifier and not
          // a predefined_type, so we must explicitely list all possibilities.
          // TODO: should we use '_reserved_identifier'? Should all the element in
          // 'predefined_type' be added to '_reserved_identifier'?
          alias($.predefined_type, $.identifier),
          ...PAREN_TYPE_NAMES.map((k) => keywordName($, k)),
        )),
        'is',
        field('type', $.type),
      ),

      type_predicate_annotation: $ => seq(
        seq(':', $.type_predicate),
      ),

      // Type query expressions are more restrictive than regular expressions
      // `abstract` is also an expression keyword token. Keep the identifier
      // interpretation in competing type parses such as f<typeof abstract>(x).
      // After `(` these words lex as keywords (PAREN_TYPE_NAMES): (typeof type)[].
      _type_query_identifier: $ => choice(
        $.identifier,
        keywordName($, 'abstract'),
        ...PAREN_TYPE_NAMES.map((k) => keywordName($, k)),
      ),

      _type_query_member_expression: $ => seq(
        field('object', choice(
          $._type_query_identifier,
          $.this,
          alias($._type_query_member_expression, $.member_expression),
        )),
        '.',
        field('property', choice(
          $.private_property_identifier,
          alias($.identifier, $.property_identifier),
          alias('abstract', $.property_identifier),
        )),
      ),
      _type_query_subscript_expression: $ => seq(
        field('object', choice(
          $.identifier,
          $.this,
          alias($._type_query_subscript_expression, $.subscript_expression),
          alias($._type_query_member_expression, $.member_expression),
        )),
        '[', field('index', choice($.predefined_type, $.string, $.number)), ']',
      ),
      _type_query_instantiation_expression: $ => seq(
        field('function', choice(
          $._type_query_identifier,
          alias($._type_query_member_expression, $.member_expression),
        )),
        field('type_arguments', $.type_arguments),
      ),
      type_query: $ => seq(
        'typeof',
        choice(
          alias($._type_query_subscript_expression, $.subscript_expression),
          alias($._type_query_member_expression, $.member_expression),
          $.import_type,
          alias($._type_query_instantiation_expression, $.instantiation_expression),
          $._type_query_identifier,
          $.this,
        ),
      ),

      index_type_query: $ => seq(
        'keyof',
        choice($.primary_type, $.readonly_type, $.infer_type),
      ),

      lookup_type: $ => seq(
        $.primary_type,
        '[',
        $.type,
        ']',
      ),

      mapped_type_clause: $ => seq(
        // tsc takes the keyword `type` as the key name (`[type in keyof T]`).
        field('name', choice($._type_identifier, alias('type', $.type_identifier))),
        ...mappedTypeTail($),
      ),

      _keyword_mapped_type_signature: $ => seq(
        optional(seq(field('sign', optional(choice('-', '+'))), 'readonly')),
        '[',
        alias($._keyword_mapped_type_clause, $.mapped_type_clause),
        ']',
        field('type', choice(
          $.type_annotation,
          $.omitting_type_annotation,
          $.adding_type_annotation,
          $.opting_type_annotation,
        )),
      ),
      _keyword_mapped_type_clause: $ => seq(
        field('name', choice(...MAPPED_KEY_KEYWORDS.map((k) => alias(k, $.type_identifier)))),
        ...mappedTypeTail($),
      ),

      literal_type: $ => choice(
        alias($._number, $.unary_expression),
        $.number,
        $.string,
        $.true,
        $.false,
        $.null,
        $.undefined,
      ),

      // No precedence, so that `x < -1, y` can still be a comparison (see the conflict).
      _number: $ => seq(
        field('operator', choice('-', '+')),
        field('argument', $.number),
      ),

      existential_type: _ => '*',

      flow_maybe_type: $ => prec.right(seq('?', $.primary_type)),

      parenthesized_type: $ => seq('(', $.type, ')'),

      // Used by _keyword_first_parameters. Keep these two above predefined_type: the order of the
      // rules decides which reading wins a tie, and below it `x = b<K> as (never)` is read as the
      // comparison `b < K > as(never)`.
      _keyword_required_parameter: $ => seq(
        field('pattern', choice(keywordName($, 'unknown'), keywordName($, 'never'))),
        field('type', optional($.type_annotation)),
        optional($._initializer),
      ),
      _keyword_optional_parameter: $ => seq(
        field('pattern', choice(keywordName($, 'unknown'), keywordName($, 'never'))),
        '?',
        field('type', optional($.type_annotation)),
        optional($._initializer),
      ),

      predefined_type: _ => choice(
        'any',
        'number',
        'boolean',
        'string',
        'symbol',
        // One token, so `unique` alone is never a keyword: it stays a name in
        // `i < unique.length` and `[unique: T]`. Between the words: whitespace
        // (the same class as `extras`) and comments; a line comment must reach
        // its newline, so `unique // the symbol` does not complete the token.
        alias(token(seq('unique', /([\s\p{Zs}\uFEFF\u2028\u2029\u2060\u200B]|\/\/[^\r\n\u2028\u2029]*(\r\n|\r|\n|\u2028|\u2029)|\/\*[^*]*\*+([^/*][^*]*\*+)*\/)+/, 'symbol')), 'unique symbol'),
        'void',
        'unknown',
        'never',
        'object',
      ),

      type_arguments: $ => seq(
        choice('<', alias($._type_arguments_lt, '<')),
        commaSep1($.type),
        optional(','),
        '>',
      ),

      // `{ [namespace in K]: X }` (#146), only as the one member of a type literal: in an
      // interface, a class, an object literal or a pattern `[namespace in K]` is a computed
      // name. tsc also parses members after a mapped type, but its checker rejects them.
      // It stands before object_type because an equal parse goes to the earlier rule. A dynamic
      // precedence would also favour type arguments over `f(i < n, { [set in k]: 1 }, x >> y)`.
      _keyword_mapped_type: $ => seq(
        '{',
        alias($._keyword_mapped_type_signature, $.index_signature),
        optional(seq(optional($._member_end_marker), optional($._type_member_end_marker), $._semicolon)),
        '}',
      ),

      object_type: $ => seq(
        choice('{', '{|'),
        optional(seq(
          optional(choice(',', ';')),
          sepBy1(
            choice(',', seq(optional($._member_end_marker), $._semicolon)),
            choice(
              // `export` may be a member name here: the scanner ignores the
              // export statement's _no_asi_marker where _member_signature_marker
              // and _member_end_marker are both valid.
              $.export_statement,
              $.property_signature,
              $.call_signature,
              $.construct_signature,
              $.index_signature,
              $.method_signature,
            ),
          ),
          optional(choice(',', seq(optional($._member_end_marker), optional($._type_member_end_marker), $._semicolon))),
        )),
        choice('}', '|}'),
      ),

      call_signature: $ => $._call_signature,

      property_signature: $ => seq(
        optional($.accessibility_modifier),
        optional('static'),
        optional($.override_modifier),
        optional('readonly'),
        field('name', $._property_name),
        optional('?'),
        field('type', optional($.type_annotation)),
      ),

      _call_signature: $ => seq(
        field('type_parameters', optional($.type_parameters)),
        field('parameters', $.formal_parameters),
        field('return_type', optional(
          choice($.type_annotation, $.asserts_annotation, $.type_predicate_annotation),
        )),
      ),

      type_parameters: $ => seq(
        '<', commaSep1($.type_parameter), optional(','), '>',
      ),

      type_parameter: $ => seq(
        optional('const'),
        optional($.variance),
        // `out` stays usable as a parameter name (`<out>`,
        // `<out = X>`, `<in out>` = modifier `in` on a parameter named `out`),
        // as tsc accepts it (brajevicm@9fcaa13). tsc also takes `const` on
        // either side of the variance (`<in const T>`).
        optional('const'),
        // In .ts `<type>(x) => x` competes with a type assertion, whose type takes
        // PAREN_TYPE_NAMES as keywords; the type parameter must take them too. Not
        // in TSX, which has no type assertions: there the words would lex as keywords
        // after `<` and break JSX elements named `set` or `module`.
        field('name', choice(
          $._type_identifier,
          alias('out', $.type_identifier),
          ...(dialect === 'typescript' ? PAREN_TYPE_NAMES.map((k) => alias(k, $.type_identifier)) : []),
        )),
        field('constraint', optional($.constraint)),
        field('value', optional($.default_type)),
      ),

      default_type: $ => seq(
        '=',
        $.type,
      ),

      constraint: $ => seq(
        choice('extends', ':'),
        $.type,
      ),

      construct_signature: $ => seq(
        optional('abstract'),
        'new',
        field('type_parameters', optional($.type_parameters)),
        field('parameters', $.formal_parameters),
        field('type', optional($.type_annotation)),
      ),

      index_signature: $ => seq(
        optional(choice(
          // A class's static index signature (tsc 4.3+). `static` on a type member is a
          // tsc error, accepted here (property_signature accepts it too). The marker
          // keeps `static` on its own line part of the member, as in tsc. A sign is for
          // mapped types only, so it never follows `static`.
          seq('static', optional($._modifier_marker), optional('readonly')),
          seq(field('sign', optional(choice('-', '+'))), 'readonly'),
        )),
        '[',
        choice(
          seq(
            field('name', choice(
              $.identifier,
              alias($._reserved_identifier, $.identifier),
            )),
            ':',
            field('index_type', $.type),
          ),
          $.mapped_type_clause,
        ),
        ']',
        field('type', choice(
          $.type_annotation,
          $.omitting_type_annotation,
          $.adding_type_annotation,
          $.opting_type_annotation,
        )),
      ),

      _class_index_signature: $ => seq(
        optional(choice(
          // A class's static index signature (tsc 4.3+). `static` on a type member is a
          // tsc error, accepted here (property_signature accepts it too). The marker
          // keeps `static` on its own line part of the member, as in tsc. A sign is for
          // mapped types only, so it never follows `static`.
          $._class_member_modifiers,
          seq(field('sign', choice('-', '+')), 'readonly'),
        )),
        '[',
        choice(
          seq(
            field('name', choice(
              $.identifier,
              alias($._reserved_identifier, $.identifier),
            )),
            ':',
            field('index_type', $.type),
          ),
          $.mapped_type_clause,
        ),
        ']',
        field('type', choice(
          $.type_annotation,
          $.omitting_type_annotation,
          $.adding_type_annotation,
          $.opting_type_annotation,
        )),
      ),

      array_type: $ => seq($.primary_type, '[', ']'),
      tuple_type: $ => seq(
        '[', commaSep($._tuple_type_member), optional(','), ']',
      ),
      readonly_type: $ => seq('readonly', $.type),

      // tsc allows a leading `|` / `&` only at the start of a type, so a nested
      // `b & &c` must not make `a < b && c > (d)` a generic call: the penalty
      // outweighs the generic call's dynamic precedence (#77).
      union_type: $ => choice(
        prec.left(seq($.type, '|', $.type)),
        prec.dynamic(-2, prec.left(seq('|', $.type))),
      ),
      intersection_type: $ => choice(
        prec.left(seq($.type, '&', $.type)),
        prec.dynamic(-2, prec.left(seq('&', $.type))),
      ),

      function_type: $ => prec.left(seq(
        choice(
          seq(
            field('type_parameters', optional($.type_parameters)),
            field('parameters', $.formal_parameters),
          ),
          // Not after type parameters: `<T>(unknown) => T` already parses, and taking the keyword
          // there breaks the generic arrow in `a < (<T,>(unknown) => x)(1)`.
          field('parameters', alias($._keyword_first_parameters, $.formal_parameters)),
        ),
        '=>',
        field('return_type', choice($.type, $.asserts, $.type_predicate)),
      )),

      // `(unknown) => T`, `(never?: T) => U`: a first parameter named by a predefined type that
      // is not a name elsewhere (#146). For function types only, where these words already lex
      // as keywords after `(`; in an expression `(unknown)` must stay an identifier.
      // The penalty keeps the comparison in `f(i < n, (unknown) => x >> 1)`. Outside call
      // arguments and array elements, `a < b, (unknown) => x >> 1` is still read as type arguments,
      // as it is for an ordinary name.
      _keyword_first_parameters: $ => prec.dynamic(-1, seq(
        '(',
        choice(
          alias($._keyword_required_parameter, $.required_parameter),
          alias($._keyword_optional_parameter, $.optional_parameter),
        ),
        repeat(seq(',', $._formal_parameter)),
        optional(','),
        ')',
      )),

      // tree-sitter-javascript 0.23.1's rule, with the marker the scanner reads before `}`
      // (#47). Compare with upstream's object_pattern when bumping that dependency.
      object_pattern: $ => prec('object', seq(
        '{',
        commaSep(optional(choice(
          $.pair_pattern,
          $.rest_pattern,
          $.object_assignment_pattern,
          alias(
            choice($.identifier, $._reserved_identifier),
            $.shorthand_property_identifier_pattern,
          ),
        ))),
        optional($._pattern_end_marker),
        '}',
      )),

      _type_identifier: $ => alias($.identifier, $.type_identifier),

      _reserved_identifier: (_, previous) => choice(
        'abstract',
        'declare',
        'namespace',
        'type',
        'public',
        'private',
        'protected',
        'override',
        'readonly',
        'module',
        'any',
        'number',
        'boolean',
        'string',
        'symbol',
        'export',
        'object',
        'using',
        previous,
      ),

      // The JavaScript rule, plus `new`: a member name (`{ new: 1 }`, `new?: T`), but never an
      // expression or a binding. As an expression it made the `as` of `new as()` an operator.
      _property_name: ($, previous) => choice(
        alias('new', $.property_identifier),
        previous,
      ),
    },
  });
};

/**
 * The whole import or export specifier rule. Specifiers whose first word is
 * the keyword `type` or `typeof` are read as tsc's
 * parseImportOrExportSpecifier reads them:
 * `{ type }`, `{ type as x }` and `{ type as as }` name `type`; `{ type as }`
 * and `{ type as as x }` are type-only specifiers of `as`; `{ typeof as x }`
 * and `{ typeof }` name `typeof`. Flow's `typeof`
 * modifier mirrors `type`: `{ typeof as }` and `{ typeof as as x }` keep it on
 * a name `as`. After these keywords `as` lexes as the keyword, so every such
 * name is an aliased keyword token.
 * Specifiers with an ordinary first name use the inherited JavaScript rule,
 * optionally after a `type` or `typeof` modifier.
 *
 * @param {GrammarSymbols<string>} $
 * @param {RuleOrLiteral} previous the JavaScript import/export specifier rule
 * @param {RuleOrLiteral} aliasName what may follow `as` besides `type`/`as`
 * @returns {ChoiceRule}
 */
function specifier($, previous, aliasName) {
  const typeName = keywordName($, 'type');
  const asName = keywordName($, 'as');
  const typeofName = keywordName($, 'typeof');
  const aliasTail = seq('as', field('alias', choice(aliasName, typeName, asName)));
  return choice(
    seq(optional(choice('type', 'typeof')), previous),
    seq(field('name', typeName), optional(aliasTail)),
    seq('type', field('name', asName), optional(aliasTail)),
    seq(field('name', typeofName), optional(aliasTail)),
    seq('typeof', field('name', asName), optional(aliasTail)),
  );
}

/**
 * What follows the key name in a mapped type: `in T`, `in T as U`.
 *
 * @param {GrammarSymbols<string>} $
 * @returns {RuleOrLiteral[]}
 */
function mappedTypeTail($) {
  return ['in', field('type', $.type), optional(seq('as', field('alias', $.type)))];
}

/**
 * A keyword token used as a name: it keeps the `identifier` node kind.
 *
 * @param {GrammarSymbols<string>} $
 * @param {string} word
 * @returns {AliasRule}
 */
function keywordName($, word) {
  return alias(word, $.identifier);
}

/**
 * TYPE_KEYWORD_NAMES as type_identifier leaves, for places that take only a type name.
 *
 * @param {GrammarSymbols<string>} $
 * @returns {AliasRule[]}
 */
function typeKeywordNames($) {
  return TYPE_KEYWORD_NAMES.map((k) => alias(k, $.type_identifier));
}

/**
 * The `kind` of a using declaration: `using` or `await using` (#69).
 *
 * @returns {RuleOrLiteral}
 */
function usingKind() {
  return field('kind', choice('using', seq('await', 'using')));
}

/**
 * A declarator after `using`: an identifier (or `of`) that may take `!`, or a
 * destructuring pattern from `patterns`, each with an optional type and initializer.
 *
 * @param {GrammarSymbols<string>} $
 * @param {RuleOrLiteral} patterns
 * @returns {RuleOrLiteral}
 */
function usingDeclarator($, patterns) {
  return seq(
    choice(
      seq(field('name', choice($._using_name, keywordName($, 'of'))), optional('!')),
      field('name', patterns),
    ),
    field('type', optional($.type_annotation)),
    optional($._initializer),
  );
}

/**
 * Share method syntax while keeping contextual keyword names local to classes.
 *
 * @param {GrammarSymbols<string>} $
 * @param {RuleOrLiteral} name
 * @param {boolean} [markers] the ASI markers after `static`, `get` and `set`
 * @returns {SeqRule}
 */
function methodSignature($, name, markers = true) {
  const modifier = (word, marker = $._modifier_marker) => markers ? seq(word, optional(marker)) : word;
  return seq(
    ...(name.name === '_class_member_name' ? [optional($._class_member_modifiers)] : [
      optional($.accessibility_modifier),
      optional(modifier('static')),
      optional($.override_modifier),
      optional('readonly'),
    ]),
    optional('async'),
    optional(choice(modifier('get', $._accessor_marker), modifier('set', $._accessor_marker), '*')),
    field('name', name),
    optional('?'),
    optional($._member_signature_marker),
    $._call_signature,
  );
}

/**
 * Creates a rule to match one or more of the rules separated by a comma
 *
 * @param {RuleOrLiteral} rule
 *
 * @returns {SeqRule}
 */
function commaSep1(rule) {
  return sepBy1(',', rule);
}

/**
 * Creates a rule to optionally match one or more of the rules separated by a comma
 *
 * @param {RuleOrLiteral} rule
 *
 * @returns {SeqRule}
 */
function commaSep(rule) {
  return sepBy(',', rule);
}

/**
 * Creates a rule to optionally match one or more of the rules separated by a separator
 *
 * @param {RuleOrLiteral} sep
 *
 * @param {RuleOrLiteral} rule
 *
 * @returns {ChoiceRule}
 */
function sepBy(sep, rule) {
  return optional(sepBy1(sep, rule));
}

/**
 * Creates a rule to match one or more of the rules separated by a separator
 *
 * @param {RuleOrLiteral} sep
 *
 * @param {RuleOrLiteral} rule
 *
 * @returns {SeqRule}
 */
function sepBy1(sep, rule) {
  return seq(rule, repeat(seq(sep, rule)));
}
