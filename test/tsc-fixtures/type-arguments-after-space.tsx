// `<<` that opens type arguments after a space or a line break.
declare function f<A, B = 1>(x?: any): any;
declare class A<T> { constructor(x?: any) }
declare const o: { p: typeof f } | undefined;
type B = 1;
f <<T>(x: T) => T>(1);
f <<T>() => B>();
f
<<T>(x: T) => T>(1);
f /* c */ <<T>(x: T) => T>(1);
f // c
<<const T,>(x: T) => T, B>(1);
new A <<T>() => B>();
o?.p <<T>() => B>();
const g = f <<T>() => B, 2>;
const n = 1 <<2 | 3 << 4;
const c = [n << n, n > (n)];
