// Variables named as modifiers, first in parentheses.
declare var override: any;
declare const x: any;
declare namespace n { var a: any }
const a = (override(x));
const b = (override<string>(x) || x);
const c = (override < 1);
const d = (override) => 1;
class B { z = 1 }
class A extends B { constructor(public x: string, private readonly y: string, public override z: number) { super() } }
function g(public2: any, [x2, y2]: [number, number]) {}
