// An abstract class with no name as a default export (#142).
declare const dec: any;
declare const foo: any;
declare class B<T> { b: T }
interface I { i: number }
export default abstract class { x!: number; abstract y: string; abstract m(): void }
(foo);
declare module "a" { export default abstract class<T> extends B<T> implements I { i: number } }
declare module "b" { export default abstract class implements I { i: number } }
declare module "c" { export default abstract /* c */ class { get x(): number } }
