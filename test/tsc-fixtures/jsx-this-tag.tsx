// `this` in a JSX tag name (#170).
declare const T: any;
const a = <this.Comp />;
const b = <this.a.B x={1}>t</this.a.B>;
const c = <this.C<string> />;
const d = <this />;
const e = <this></this>;
const f = <this:a />;
const g = <this:a></this:a>;
const h = <a.this this this:b="c" />;
const i = <this
  .Comp />;
