import{p as b,l as g,n as h,q as x,t as y,C as E,S as k,w as $,v as C,x as A,y as j,z as D}from"./index-Bt4JcDRa.js";const R=()=>({declUnits:[],vars:new Map,binds:new Map,jobs:new Map,lists:new Map,tables:new Map}),T=(e,t)=>{for(const s of t){let r=null;(s.type==="FunDecl"||s.type==="TableDecl"||s.type==="VarAssign"&&s.value.type!=="GetBinding")&&(r=s.name),r&&(s.type==="VarAssign"&&d(s.value)||(e.declUnits=e.declUnits.filter(a=>!((a.type==="VarAssign"||a.type==="FunDecl"||a.type==="TableDecl")&&a.name===r)),e.declUnits.push(s)))}},d=e=>{const t=e==null?void 0:e.type;if(t==="Rnd"||t==="Switch"||t==="FunCall")return!0;if(t==="Arith"){const s=e;return d(s.left)||d(s.right)}return!1};let F=R();const U=/^stack:/i,V=/^clear\s*(?:\(\s*\))?\s*;?$/i,O=e=>{const t=e.suggestions.length?`
  did you mean: ${e.suggestions.join(", ")}?`:"";return`${e.message}${t}
`},L=e=>{const t=e.trimStart(),s=/^(?:parse|compile) error at (\d+):\d+:/.exec(t);if(s)return Number(s[1]);if(t.startsWith("FAIL")){const r=/\bat line (\d+):/.exec(t);if(r)return Number(r[1])}return null},M=(e,t)=>e.split(`
`).map(s=>{const r=L(s);return r!==null&&r<=t?`stack: ${s}`:s}).join(`
`),P=()=>{let e=null;return{handleStackCommand:s=>{const r=s.trim();if(!U.test(r))return null;const a=r.slice(6).trim();if(a.length===0)return{text:e?`${e.text}
`:`stack empty
`};if(V.test(a))return e=null,{text:`ok stack cleared
`};try{const c=b(a).units.length;return e={text:a,lineCount:a.split(`
`).length},{text:`ok stack (${c} statements)
`}}catch(c){return c instanceof g?{text:O(c)}:{text:`${c instanceof Error?c.message:String(c)}
`}}},current:()=>e,reset:()=>{e=null}}},f=P(),_=e=>{const t=e.suggestions??[],s=t.length?`
  did you mean: ${t.join(", ")}?`:"";return`${e.message}${s}
`},W=async e=>{const t=F;let s,r;try{const n=Object.fromEntries([...t.lists].map(([i,l])=>[i,l.columns])),o=Object.fromEntries([...t.tables].map(([i,l])=>[i,{columns:l.columns,rows:l.rows}])),u=Object.fromEntries([...t.tables].map(([i,l])=>[i,l.columns])),p=b(e,{listVars:n,tableCols:u});r=await h(p,x),s=y({...r,units:[...t.declUnits,...r.units]},{runtimeVars:[...t.vars].map(([i,l])=>({name:i,dim:l.dim})),lists:n,tables:o})}catch(n){return n instanceof g||n instanceof E?{text:_(n)}:n instanceof k?{text:`${n.message}
`}:{text:`${n instanceof Error?n.message:String(n)}
`}}const a=[...t.declUnits,...r.units],c={runtimeVars:[...t.vars].map(([n,o])=>({name:n,dim:o.dim})),lists:Object.fromEntries([...t.lists].map(([n,o])=>[n,o.columns])),tables:Object.fromEntries([...t.tables].map(([n,o])=>[n,{columns:o.columns,rows:o.rows}]))},S=j(t,(n,o,u,p,i)=>D(n,o,u,p,a,c,i)),m=C(t);for(const n of s.warnings)m.lines.push(`warn: ${n}`);return await $(async()=>{for(const n of s.units){let o;try{o=await A(n,m,S)}catch(u){m.lines.push(u instanceof Error?u.message:String(u)),o=!1}if(!o)break}}),T(t,r.units),{text:m.lines.map(n=>`${n}
`).join("")}},G=async e=>{const t=f.handleStackCommand(e);if(t)return t;const s=f.current(),r=s?`${s.text}
${e}`:e,a=await W(r);return s?{text:M(a.text,s.lineCount)}:a};export{G as runDslWeb};
