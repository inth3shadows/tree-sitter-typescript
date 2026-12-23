// Decorators before and after `export default` (#142).
declare const dec: any;
export default @dec @dec() abstract class { abstract m(): void }
