import {createRequire} from 'node:module';
const [S,REPO,secs,seed,dir]=process.argv.slice(2);
const req=createRequire(REPO+'/package.json');
const ts=req('typescript');
const {Parser,Language}=await import(req.resolve('web-tree-sitter'));await Parser.init();
const mk=async f=>{const p=new Parser();p.setLanguage(await Language.load(f));return p};
const M=[await mk(S+'/v4/v4-typescript.wasm'),await mk(S+'/v4/v4-tsx.wasm')],N=[await mk(`${S}/${dir}/${dir}-typescript.wasm`),await mk(`${S}/${dir}/${dir}-tsx.wasm`)];
let r=+seed*7919;
const rnd=n=>{r=(r+0x6D2B79F5)|0;
let t=Math.imul(r^(r>>>15),1|r);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)%n};
const pick=a=>a[rnd(a.length)];
const U=()=>pick(['unknown','unknown','unknown','never','string','k']);
const T=()=>pick(['K','unknown','never','string','F<unknown>','unknown[]','a.b','(unknown)','{ a: unknown }','unknown | K',ft]);
const TT=d=>{const t=T();return typeof t==='string'?t:d>1?'K':t(d+1)};
const X=()=>pick(['x','1','unknown','never','(unknown)','(never)','(unknown, x)','(unknown) => x','(unknown).b','(unknown.b)','x > y','x >> y','(y)','f(unknown)','!unknown','async (unknown) => x','(never ? x : y)','unknown < never','(unknown < x)','(unknown = x)','(unknown as K)']);
const par=d=>{const u=U();return u+pick(['','','','?',': '+TT(d),'?: '+TT(d),' = x','.b','[]',' | K',' extends K ? 1 : 2'])};
const rest=d=>pick(['','','',', x',', string',', unknown',', ...r',', { a }',', b?: '+TT(d),','])
;
const sp=()=>pick(['','','',' ','\n',' /*c*/ ']);
function ft(d=0){return `(${sp()}${par(d)}${sp()}${rest(d)})${pick([' ',' ',' ','\n',''])}=> ${TT(d)}`}
const pt=()=>pick([()=>`(${U()})`,()=>`(${U()}${sp()})[]`,()=>`(${TT(1)})`,()=>`(${ft(1)}) | K`,()=>ft(),()=>ft(),()=>ft()])();
const TP=()=>pick(['<T,>','<T,>','<T extends U>','<T, V>','<const T,>','<T = K>','<T>']);
const GA=()=>`${pick(['','','async '])}${TP()}${sp()}(${par(0)}${rest(0)})${pick(['',': K',': '+TT(1)])} => ${X()}`;
const G=()=>pick([()=>`(${GA()})`,()=>`(${GA()})(${X()})`,()=>`{ k: ${GA()} }.k(b)`,()=>`{ m${TP()}(${par(0)}) {} }`,()=>`[${GA()}]`,()=>`function ${TP()}(${par(0)}) {}`,()=>`class { m${TP()}(${par(0)}) {} }`,()=>`f(${GA()})`,()=>`f<${pt()}>(${GA()})`,()=>`{ m(${par(0)}) {} }`,()=>`{ [unknown]: (${par(0)}) => 1 }`,()=>`new (class { constructor(${par(0)}) {} })`])();
const C=[()=>`f(a < ${G()});`,()=>`f(a < ${G()}, ${X()} > (y));`,()=>`if (a < ${G()}) {}`,()=>`x = a < ${G()} > ${X()};`,()=>`x = a < ${G()} >> 1;`,()=>`x = ${GA()};`,()=>`f(i < n, ${G()}, x >> y);`,()=>`x = [a < b, ${GA()}];`,()=>`x = a < b ? ${GA()} : ${G()};`,()=>`type A = ${TP()}${ft()};`,()=>`f<K, ${TP()}${ft()}>(${G()});`,()=>`f<${TP()}${ft()}>(x);`,()=>`type A = abstract new ${TP()}${ft()};`,()=>`type A = F<F<${ft()}>>;`,()=>`x = y as ${TP()}${ft()};`,()=>`type A = ${pt()};`,()=>`type A = ${pt()}\n${pick(['f(x)','(x)','(unknown) => x','type B = 1','[x]'])};`,()=>`let v: ${pt()} = ${X()};`,()=>`let v: ${pt()};`,()=>`v = x as ${pt()};`,()=>`f<${pt()}>(${X()});`,()=>`f<${pt()}, K>(${X()});`,()=>`f<K, ${pt()}>\`t\`;`,()=>`f(i < n, ${X()}, x >> y);`,()=>`f(i < ${X()}, ${X()} > ${X()});`,()=>`i < ${X()} > ${X()};`,()=>`i < ${X()};`,()=>`i < ${X()}, ${X()} >> 1;`,()=>`v = [i < ${X()}, ${X()} > (x)];`,()=>`(${X()});`,()=>`f(${X()}, ${X()});`,()=>`(p: ${pt()}): ${pt()} => ${X()};`,()=>`(${par(0)}${rest(0)}) => ${X()};`,()=>`async (${par(0)}${rest(0)}): Promise<${pt()}> => ${X()};`,()=>`function f(${par(0)}${rest(0)}): ${pt()} {}`,()=>`class C { m(${par(0)}): ${pt()} {} p: ${pt()}; q = ${X()} }`,()=>`interface I { m(${par(0)}): ${pt()}; p: ${pt()}\n (${par(0)}): K }`,()=>`type A = new ${ft()};`,()=>`type A = <T>${ft()};`,()=>`type A = B extends ${pt()} ? ${pt()} : ${pt()};`,()=>`type A = B extends (${ft()}) ? 1 : 2;`,()=>`type A = [${pt()}, a: ${pt()}];`,()=>`type A = keyof (${ft()});`,()=>`function f(x): x is ${pt()} {}`,()=>`x = y ? ${X()} : ${X()};`,()=>`x = y ? (${U()}) : ${X()} => ${X()};`,()=>`x = <${pt()}>y;`,()=>`let f = <T,>(${par(0)}): ${pt()} => ${X()};`,()=>`new C<${pt()}>(${X()});`,()=>`v = x satisfies ${pt()} && ${X()};`,()=>`<C<${pt()}> a={i < ${X()}} />;`,()=>`type A<T extends ${pt()} = ${pt()}> = T;`,()=>`abstract class D { abstract p: ${pt()}\n abstract get g(): ${pt()} }`];
const err=s=>/\(ERROR|\(MISSING/.test(s);
const px=(p,s)=>{const t=p.parse(s),o=t.rootNode.toString();t.delete();return o};
const st={inputs:0,valid:0,withTarget:0,changed:0,wrongToRight:0,rightToWrong:0,cleanToErr:0,errToClean:0,changedOther:0,invalidCleanToErr:0,stillWrongTargets:0};
const ex=[],oth=[],sw=[];
const seen=new Set(),rr=[];
const t0=Date.now();while(Date.now()-t0<secs*1000){const s=pick(C)();
const x=s.startsWith('<C')?1:rnd(2);if(seen.has(x+s))continue;seen.add(x+s);st.inputs++;
const sf=ts.createSourceFile(x?'a.tsx':'a.ts',s,99,true,x?ts.ScriptKind.TSX:ts.ScriptKind.TS);
const m=px(M[x],s),n=px(N[x],s);
 if(sf.parseDiagnostics.length){if(!err(m)&&err(n))st.invalidCleanToErr++;continue}st.valid++;
const k=[];(function v(q){if(ts.isFunctionTypeNode(q)&&q.parameters[0]&&/^(unknown|never)$/.test(q.parameters[0].name.getText()))k.push([q.parameters[0].name.getStart(),q.parameters[0].name.end]);ts.forEachChild(q,v)})(sf);
let w=m;if(k.length){st.withTarget++;
let q=s;for(const[a,b]of k.sort((a,b)=>b[0]-a[0]))q=q.slice(0,a)+'q'.repeat(b-a)+q.slice(b);w=px(M[x],q)}
 if(m!==n)st.changed++;if(err(m)&&!err(n))st.errToClean++;if(!err(m)&&err(n)){st.cleanToErr++;ex.push('ERR '+s)}
 if((m===w&&n!==w&&!err(m))||(!err(m)&&err(n))){const q=s.replace(/\bunknown\b/g,'qnknown').replace(/\bnever\b(?!\s*[;\]|])/g,'qever');
const same=px(M[x],q)===px(N[x],s);if(same){st.parity=(st.parity??0)+1}else{st.realReg=(st.realReg??0)+1;rr.push((err(n)?'ERR ':'')+s)}}
 if(m!==w&&n===w)st.wrongToRight++;else if(m===w&&n!==w&&!err(m)){st.rightToWrong++;ex.push(s)}else if(m!==n&&n!==w){st.changedOther++;oth.push((err(m)?'E':'c')+(err(n)?'E ':'c ')+s)}else if(k.length&&n!==w){st.stillWrongTargets++;sw.push(s)}}
console.log(JSON.stringify(st));
const sh=a=>a.sort((x,y)=>x.length-y.length).slice(0,10).map(s=>'  '+JSON.stringify(s)).join('\n');console.log('regressions that an ordinary name does not have on main\n'+sh(rr)+'\nchanged, not right\n'+sh(oth)+'\nstill wrong\n'+sh(sw));
