// A function type's first parameter can be named `unknown` or `never` (#146).
type A = (unknown) => void;
type B = (never?: string, x?: number) => (unknown: number) => void;
type C = { p: (unknown, string) => void; q: ((unknown) => void) | null };
type D = (unknown)[] | (never);
declare const unknown: any, i: number, n: number, f: any;
f<string, (unknown) => void>(unknown);
f(i < n, (unknown) => n >> 1, (unknown));
f(i < (<T,>(unknown) => n)(1));
if (i < (<T extends number>(never: T): number => 1)(n)) {}
type E = <T>(unknown) => T;
const a = f<string> as (never);
const b = f.g<string> satisfies (unknown) | null;
