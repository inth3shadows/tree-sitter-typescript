// A `new` expression as the constructor of another `new`.
declare const A: any;
declare const x: any;
new new A;
new new A();
new new A()();
new new A(x)(x);
new new new A()()();
new new A<string>()<number>(x);
new new A.b.C()();
new new A().b();
new new A().b;
new new A()[0]();
new new A()!();
new new A()`x`();
new
new A();
const y = new new A() as string;
const z = [new new A(), new A() < x, new A().b(), new A()()];
class B { new?: string; static new = 1 }
interface I { new?: string; new(): I }
