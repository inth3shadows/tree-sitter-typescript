type A = (unknown) => void;
type B = (unknown) => string;
type C = (never) => void;
type D = { f: (unknown) => void };
f(a < (<T,>(unknown) => unknown)(1));
