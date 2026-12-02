"""Fixed protocol: validate file bytes, IQ readout distributions, independent numerical checks,
and held-out null/alternative simulations. No time-axis or quantum-mechanism inference from IQ shots."""
import sys, pathlib, hashlib, json, math, random, concurrent.futures
import numpy as np
from scipy.io import loadmat
from scipy.stats import binomtest
from scipy.spatial.distance import cdist
ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"src/server_runtime/python_worker"))
import scientific_worker as w

def iq():
    expected={"fig4c.mat":"3553dca193e7c3d9ad378b1c609d99341759bf48c66f3efb0649117b84c534bf","fig4e.mat":"8fb5bbf6fe6237f4c9ca96d502db56576b120e042ca8915de112be1eabfd8f06","fig3.mat":"569c7344256ed9d16fbfd193a345a4be7abf2903ac354a342763783886771880"}
    out={}
    for file,h in expected.items():
        path=ROOT/"data/raw/zenodo_15957274"/file
        actual=hashlib.sha256(path.read_bytes()).hexdigest()
        if not isinstance(h,str) or len(h)!=64 or len(actual)!=64:
            raise AssertionError("Invalid digest format")
        if actual != h:
            out[file]={"status":"QUARANTINED_HASH_MISMATCH","expected":h,"actual":actual}
            continue
        d=loadmat(path)
        fields={k:list(v.shape) for k,v in d.items() if not k.startswith("__")}
        out[file]={"status":"HASH_MATCHES_CATALOG","sha256":h,"fields":fields,"time_axis_verified":False}
        if file=="fig3.mat":
            out[file]["scope"]="derived_frequency_sweep_only; excluded from time-series and IQ readout validation"
        if file=="fig4e.mat":
            arrays=[np.ravel(d[k]) for k in ("IQ0","IQ1")]
            assert all(np.iscomplexobj(x) and np.isfinite(x).all() for x in arrays)
            xy=[np.column_stack((x.real,x.imag)).astype(float) for x in arrays]
            # Deterministic disjoint stratified random split; nearest centroid, no tuning.
            rng=np.random.default_rng(20261202)
            train=[];test=[]
            for x in xy:
                perm=rng.permutation(len(x));k=len(x)//2
                train.append(x[perm[:k]]);test.append(x[perm[k:]])
            centers=np.stack([x.mean(axis=0) for x in train])
            counts=[int(np.sum(np.argmin(cdist(x,centers),axis=1)==i)) for i,x in enumerate(test)]
            n=[len(x) for x in test]
            out[file].update({"counts":[len(x) for x in xy],"test_n":n,"correct":counts,"balanced_accuracy":float(np.mean(np.array(counts)/n)),"classifier":"nearest centroid; random disjoint holdout; not published fidelity replication"})
    assert "balanced_accuracy" in out["fig4e.mat"],"IQ dataset unavailable or integrity mismatch"
    return out

def independent():
    records=[]
    for n in (80,81,120,121):
        rng=np.random.default_rng(n);x=rng.normal(size=n)
        s=np.array(w._fft_surrogate(x.tolist(),random.Random(7)))
        err=float(np.max(np.abs(np.abs(np.fft.rfft(x-x.mean()))-np.abs(np.fft.rfft(s-s.mean())))))
        assert err<1e-8,(n,err)
        tau=3;m=3;traj=np.stack([x[i*tau:len(x)-(m-1-i)*tau] for i in range(m)],axis=1)
        actual=w._estimate_rosenstein_lambda(traj.tolist(),theiler_window=4)
        ix=np.arange(len(traj)-12);d=cdist(traj[ix],traj[ix]);d[(np.abs(ix[:,None]-ix[None,:])<=4)|(d<=1e-9)]=np.inf
        good=np.isfinite(d).any(axis=1);i=ix[good];j=ix[np.argmin(d[good],axis=1)]
        curve=[np.log(np.linalg.norm(traj[i+k]-traj[j+k],axis=1)).mean() for k in range(1,11)]
        ref=float(np.polyfit(np.arange(1,11),curve,1)[0])
        assert abs(actual-ref)<1e-10,(actual,ref)
        records.append({"n":n,"fft_max_abs_error":err,"lambda_abs_error":abs(actual-ref)})
    return records

def one(arg):
    family,seed=arg
    rng=np.random.default_rng(seed);n=120
    if family=="white":x=rng.normal(size=n)
    elif family=="ar1":
        x=np.empty(n+100);x[0]=0
        for i in range(1,len(x)):x[i]=.75*x[i-1]+rng.normal()
        x=x[-n:]
    elif family=="logistic":
        z=rng.uniform(.1,.9);a=[]
        for i in range(220):z=4*z*(1-z);a.append(z)
        x=np.array(a[-n:])
    else:
        t=np.arange(n);x=np.sin(2*np.pi*t/15+rng.uniform(0,6.28))+.1*rng.normal(size=n)
    r=w._analyze_series_core(x.tolist(),m=3,tau_mode="ami",num_surrogates=19,seed=seed+100000)
    return family, int(r["rejectsLinearH0"]),r["surrogateRankP"]

def main():
    report={"schema":"aetherq.validation.v1","worker":w.ALGORITHM_VERSION,"zenodo":iq(),"independent":independent(),"calibration":{}}
    print("DATA_AND_REFERENCE "+json.dumps(report,sort_keys=True),flush=True)
    jobs=[(f,20270000+j*1000+i) for j,f in enumerate(("white","ar1","logistic","periodic")) for i in range(75)]
    with concurrent.futures.ProcessPoolExecutor(max_workers=4) as pool:
        rows=list(pool.map(one,jobs,chunksize=3))
    for f in ("white","ar1","logistic","periodic"):
        a=[r for r in rows if r[0]==f];k=sum(r[1] for r in a);n=len(a);ci=binomtest(k,n).proportion_ci(confidence_level=.95,method="exact")
        report["calibration"][f]={"n":n,"rejects":k,"rate":k/n,"ci95":[ci.low,ci.high]}
    report["limitations"]=["No time axis in integrated IQ shots; no chaos claim from shot ordering.","Finite-sample empirical rejection rates, not universal significance.","AR1 finite-window phase randomization only approximately exchangeable.","Reference checks are algorithmic replication, not independent physical experiment."]
    pathlib.Path("validation-report.json").write_text(json.dumps(report,indent=2,sort_keys=True))
    print("CALIBRATION "+json.dumps(report["calibration"],sort_keys=True),flush=True)
if __name__=="__main__":main()
