// A mapped type's key can be named by a keyword (#146). Anywhere but as the only member of a
// type literal, `[namespace in K]` is a computed name.
type K = 'a' | 'b';
type M<T> = { [namespace in keyof T]: T[namespace] };
type O<T> = { -readonly [module in keyof T]-?: T[module] };
type R = { [get in K as `${get}x`]: 1 };
type M_get = { [get in K]: 1 };
type M_set = { [set in K]: 1 };
type M_async = { [async in K]: 1 };
type M_static = { [static in K]: 1 };
type M_let = { [let in K]: 1 };
type M_declare = { [declare in K]: 1 };
type M_module = { [module in K]: 1 };
type M_namespace = { [namespace in K]: 1 };
type M_override = { [override in K]: 1 };
type M_public = { [public in K]: 1 };
type M_private = { [private in K]: 1 };
type M_protected = { [protected in K]: 1 };
type M_using = { [using in K]: 1 };
type M_abstract = { [abstract in K]: 1 };
type M_readonly = { [readonly in K]: 1 };
declare const namespace: any, set: any, k: any;
class C {
  [namespace in k] = 1;
  [set in k]: number;
}
const o = { [namespace in k]: 1 };
interface I {
  [namespace in k](): void;
  [module in k];
}
type P = { a: 1; [set in k](): void };
type F = ({ [set in k]: z }: any) => 1;
