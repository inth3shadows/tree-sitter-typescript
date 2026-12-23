// A signed number after `<` is a comparison, unless a type argument list closes.
declare function check(ok: boolean, message?: string): void;
declare function pick<A extends number, B extends number>(value?: number): void;
declare const x: number, y: number;
type Pair<A, B> = [A, B];

check(x < -30, `low: ${x}`);
check(x < +30, "low");
check(Math.abs(x) < -0.5, "low");
export const list = [x < -1, y];
export const object = { a: x < -1, b: 2 };
export const p = x < -1, q = 1;
for (let i = 0, low = i < -1; i < 1 && !low; i++) {}

pick<-1, 2>(y);
export let pair: Pair<-1, 2>;
export let one: -1 | 1;
