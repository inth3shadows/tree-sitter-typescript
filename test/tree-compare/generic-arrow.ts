declare function f(...a: unknown[]): void;
declare const a: number;
f(a < (<T,>(unknown) => unknown)(1));
