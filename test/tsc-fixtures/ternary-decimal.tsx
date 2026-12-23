// `?` right before `.5` starts a conditional expression; `?.` before anything else is a chain.
declare const a: { b?: number; f?: () => number; l?: number[] } | undefined;
declare const n: number;

export const half = a?.5:1;
export const quarter = n === 0?.25:-.5;
export const nested = a?.5:n?.3:.1;

export const member = a?.b;
export const element = a?.l?.[0];
export const call = a?.f?.();
export const spaced = a ? .5 : 1;
export const fallback = a?.b ?? .5;
