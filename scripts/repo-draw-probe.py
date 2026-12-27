# probe: download -> extract .ts/.tsx only -> compare old/new -> delete, one repo per worker
import sys,json,os,subprocess,tarfile,time,shutil,random,tempfile
from concurrent.futures import ThreadPoolExecutor
S,POOL,N=sys.argv[1],sys.argv[2],int(sys.argv[3])
E=[e for e in json.load(open(POOL))['entries'] if e['stratum'].startswith('stars-')]; random.Random('probe-2026-12-27').shuffle(E); E=E[:N]
def one(e):
    d=tempfile.mkdtemp(dir=S+'/probe'); r={'repo':e['repo'],'stratum':e['stratum']}
    try:
        t=time.time(); tgz=d+'/a.tgz'
        c=subprocess.run(['curl','-sfL','--max-time','90','-o',tgz,f"https://codeload.github.com/{e['repo']}/tar.gz/{e['sha']}"]).returncode
        r['dl']=round(time.time()-t,1)
        if c: r['fail']=f'curl {c}'; return r
        r['mb']=round(os.path.getsize(tgz)/1e6,1); t=time.time(); L={'ts':[],'tsx':[]}; i=0
        with tarfile.open(tgz,'r|gz') as a:
            for m in a:
                if not m.isreg() or '/node_modules/' in m.name: continue
                k='tsx' if m.name.endswith('.tsx') else 'ts' if m.name.endswith(('.ts','.mts','.cts')) else None
                if not k: continue
                p=f'{d}/{i}.{k}'; i+=1
                with open(p,'wb') as o: shutil.copyfileobj(a.extractfile(m),o)
                L[k].append(p)
        r['ex']=round(time.time()-t,1); r['files']=i; r['bytes']=sum(os.path.getsize(p) for v in L.values() for p in v); t=time.time()
        for k,v in L.items():
            if not v: continue
            sym='tree_sitter_tsx' if k=='tsx' else 'tree_sitter_typescript'; so='tsx' if k=='tsx' else 'typescript'; b='tsx' if k=='tsx' else 'ts'
            o=subprocess.run([S+'/tc/treecmp',f'{S}/so/main-{b}.so',f'{S}/so/u4-{so}.so',sym,'1'],input='\n'.join(v)+'\n',text=True,capture_output=True)
            if o.returncode: r['fail']=f'cmp {o.returncode}'
            r[k]=o.stdout.strip().split('\n')[-1]
        r['cmp']=round(time.time()-t,1)
    except Exception as x: r['fail']=repr(x)[:120]
    finally: shutil.rmtree(d,ignore_errors=True)
    return r
t=time.time()
with ThreadPoolExecutor(6) as ex: R=list(ex.map(one,E))
w=time.time()-t; json.dump(R,open(S+'/probe.json','w'),indent=1)
ok=[r for r in R if 'fail' not in r]
g=lambda k:sum(r.get(k,0) for r in ok)
print(f"{len(R)} repos, {len(ok)} ok, wall {w:.0f}s, files {g('files')}, MB down {g('mb'):.0f}, source MB {g('bytes')/1e6:.0f}, sum dl {g('dl'):.0f}s ex {g('ex'):.0f}s cmp {g('cmp'):.0f}s")
print('failed',[(r['repo'],r['fail']) for r in R if 'fail' in r]); print('zero files',sum(r['files']==0 for r in ok))
import re
ch=sum(int(re.search(r'changed (\d+)',r[k]).group(1)) for r in ok for k in('ts','tsx') if k in r); ne=sum(int(re.search(r'newErr (\d+)',r[k]).group(1)) for r in ok for k in('ts','tsx') if k in r); print('changed files',ch,'new errors',ne)
for r in sorted(ok,key=lambda r:-(r['dl']+r['ex']+r['cmp']))[:4]: print(r['repo'],r['mb'],'MB',r['files'],'files',r['dl'],r['ex'],r['cmp'])
