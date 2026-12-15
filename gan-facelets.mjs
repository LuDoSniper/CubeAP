export function faceletsGeometry(){
  const faces = "URFDLB";
  const normals = [[0,1,0],[1,0,0],[0,0,1],[0,-1,0],[-1,0,0],[0,0,-1]];
  // Each face is viewed directly from outside: row 0 at top, column 0 at left.
  const point = (f,r,c) => [[c-1,1,r-1],[1,1-r,1-c],[c-1,1-r,1],[c-1,-1,1-r],[-1,1-r,c-1],[1-c,1-r,-1]][f];
  const slots = [...faces].flatMap((_,f)=>Array.from({length:9},(_,i)=>({p:point(f,Math.floor(i/3),i%3),n:normals[f]})));
  const key=(p,n)=>p.join(",")+";"+n.join(",");
  const indexes=new Map(slots.map(({p,n},i)=>[key(p,n),i]));
  const valid=s=>typeof s==="string"&&s.length===54&&[...faces].every((f,i)=>s[9*i+4]===f&&[...s].filter(x=>x===f).length===9);
  const rotate=(v,axis,sign)=>{
    const [x,y,z]=v;
    return axis===0?[x,-sign*z,sign*y]:axis===1?[sign*z,y,-sign*x]:[-sign*y,sign*x,z];
  };
  const turn=(s,m)=>{
    if(!valid(s)||!/^[URFDLB]'?$/.test(m))throw Error("Invalid facelets or move");
    const normal=normals[faces.indexOf(m[0])], axis=normal.findIndex(Boolean), side=normal[axis], sign=m.endsWith("'")?side:-side;
    const out=[...s];
    slots.forEach(({p,n},i)=>{
      if(p[axis]!==side)return;
      const j=indexes.get(key(rotate(p,axis,sign),rotate(n,axis,sign)));
      if(j===undefined)throw Error("Facelet geometry error");
      out[j]=s[i];
    });
    return out.join("");
  };
  return {faces,slots,key,indexes,valid,turn};
}
