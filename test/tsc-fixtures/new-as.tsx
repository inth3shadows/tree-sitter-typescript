// `as` and `satisfies` as a constructor, and `new` as a member name.
declare const as: any;
declare const satisfies: any;
new as;
new as();
new
as();
new satisfies<string>();
new as.b();
new as[0]();
new as!();
new as`x`;
const x = new as as string;
const y = new satisfies satisfies string;
const z = { new: 1, get as() { return 1 } };
const w = { new() {} };
class A { new?: string; static new = 1 }
interface I { new?: string; new(): I; readonly as: string }
enum E { new }
z.new;
