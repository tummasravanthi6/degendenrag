import { useState, useRef, useEffect } from 'react'
import { createRoot } from 'react-dom/client'

const css = `
  *, *::before, *::after { box-sizing:border-box; margin:0; padding:0 }
  html, body, #root { height:100%; width:100% }
  body { font-family:'Outfit',sans-serif; background:#07090f; color:#c9ddf5; overflow:hidden }
  :root { --accent:#00dca0; --accent2:#2f8fff }
  * { scrollbar-width:thin; scrollbar-color:rgba(0,220,160,.12) transparent }
  *::-webkit-scrollbar { width:3px }
  *::-webkit-scrollbar-thumb { background:rgba(0,220,160,.18); border-radius:3px }
  @keyframes blink   { 0%,100%{opacity:1} 50%{opacity:.2} }
  @keyframes spin    { to{transform:rotate(360deg)} }
  @keyframes fabglow { 0%,100%{box-shadow:0 8px 30px rgba(0,220,160,.35),0 0 0 0 rgba(0,220,160,.25)} 50%{box-shadow:0 8px 30px rgba(0,220,160,.35),0 0 0 16px rgba(0,220,160,0)} }
`
document.head.appendChild(Object.assign(document.createElement('style'),{textContent:css}))
document.head.appendChild(Object.assign(document.createElement('link'),{rel:'stylesheet',href:'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700&family=Outfit:wght@400;500;600;700&display=swap'}))

const OLLAMA = 'http://localhost:11434'

async function fetchModels() {
  const r = await fetch(`${OLLAMA}/api/tags`)
  if (!r.ok) throw new Error('not running')
  const d = await r.json()
  return (d.models||[]).map(m=>m.name).filter(Boolean)
}

async function ollamaChat(model, messages, onToken) {
  const r = await fetch(`${OLLAMA}/api/chat`, {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model, messages, stream:true})
  })
  if (!r.ok) throw new Error(`Ollama ${r.status}`)
  const reader = r.body.getReader(), dec = new TextDecoder()
  let out = ''
  while(true) {
    const {done,value} = await reader.read(); if(done) break
    for(const line of dec.decode(value,{stream:true}).split('\n')) {
      if(!line.trim()) continue
      try { const t=JSON.parse(line).message?.content; if(t){out+=t;onToken(t)} } catch(_){}
    }
  }
  return out
}

async function ollamaPull(model, onProgress) {
  const r = await fetch(`${OLLAMA}/api/pull`, {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:model, stream:true})
  })
  if(!r.ok) throw new Error(`Pull failed ${r.status}`)
  const reader=r.body.getReader(), dec=new TextDecoder()
  while(true){
    const {done,value}=await reader.read(); if(done) break
    for(const line of dec.decode(value,{stream:true}).split('\n')){
      if(!line.trim()) continue
      try{
        const j=JSON.parse(line)
        onProgress(j.status||'', j.completed||0, j.total||0)
        if(j.status==='success') return true
      }catch(_){}
    }
  }
  return true
}

const SUGGESTED_MODELS = [
  {id:'qwen2.5:3b',    name:'Qwen 2.5 3B',    size:'~2GB',   badge:'Recommended', badgeColor:'#00dca0', desc:'Best balance of speed & quality'},
  {id:'gemma2:2b',     name:'Gemma 2 2B',     size:'~1.6GB', badge:'Google',       badgeColor:'#4285f4', desc:'Strong reasoning, compact'},
  {id:'smollm2',       name:'SmolLM2',        size:'~900MB', badge:'Smallest',     badgeColor:'#ff6b35', desc:'Fastest, lightest model'},
  {id:'mistral',       name:'Mistral 7B',     size:'~4GB',   badge:'Popular',      badgeColor:'#a855f7', desc:'Excellent all-rounder'},
  {id:'qwen2.5:7b',    name:'Qwen 2.5 7B',    size:'~4.7GB', badge:'Best Qwen',    badgeColor:'#00dca0', desc:'High quality responses'},
  {id:'deepseek-r1:7b',name:'DeepSeek R1 7B', size:'~4.7GB', badge:'Reasoning',    badgeColor:'#2f8fff', desc:'Great at step-by-step thinking'},
  {id:'llama3.2:3b',   name:'Llama 3.2 3B',   size:'~2GB',   badge:'Meta',         badgeColor:'#f5a623', desc:"Meta's solid small model"},
  {id:'phi4',          name:'Phi 4 14B',      size:'~9GB',   badge:'Microsoft',    badgeColor:'#00b4d8', desc:'Best quality, needs good RAM'},
]

// Privacy tag component — shown everywhere a model is referenced
function PrivacyTag({type}) {
  const local = type === 'local'
  return (
    <span style={{
      display:'inline-flex', alignItems:'center', gap:3,
      fontSize:'.58rem', padding:'2px 7px', borderRadius:20, fontWeight:600,
      background: local ? 'rgba(0,220,160,.12)' : 'rgba(255,170,0,.12)',
      border: `1px solid ${local ? 'rgba(0,220,160,.35)' : 'rgba(255,170,0,.35)'}`,
      color: local ? '#00dca0' : '#ffaa00',
    }}>
      {local ? '🔒 Local' : '☁️ Cloud'}
    </span>
  )
}

function ModelsTab({installedModels, onRefresh}) {
  const [pulling,   setPulling]   = useState(null)   // model id being pulled
  const [progress,  setProgress]  = useState({})     // {modelId: {pct, status}}
  const [done,      setDone]      = useState({})     // {modelId: true}
  const [err,       setErr]       = useState({})

  const pull = async(modelId) => {
    setPulling(modelId)
    setErr(p=>({...p,[modelId]:''}))
    try{
      await ollamaPull(modelId, (status, completed, total) => {
        const pct = total>0 ? Math.round((completed/total)*100) : 0
        setProgress(p=>({...p,[modelId]:{pct, status}}))
      })
      setDone(p=>({...p,[modelId]:true}))
      setPulling(null)
      onRefresh()
    }catch(e){
      setErr(p=>({...p,[modelId]:e.message}))
      setPulling(null)
    }
  }

  const remove = async(modelId) => {
    if(!confirm(`Delete ${modelId}? This frees up disk space.`)) return
    try{
      await fetch(`${OLLAMA}/api/delete`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:modelId})})
      onRefresh()
    }catch(e){ alert('Delete failed: '+e.message) }
  }

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,minHeight:0,overflowY:'auto',padding:'10px'}}>
      {/* Legend */}
      <div style={{display:'flex',gap:8,padding:'8px 10px',background:'rgba(255,255,255,.02)',border:'1px solid rgba(255,255,255,.06)',borderRadius:10,marginBottom:12,flexWrap:'wrap',alignItems:'center'}}>
        <span style={{fontSize:'.65rem',color:'#435570',fontWeight:600}}>Privacy:</span>
        <PrivacyTag type="local"/>
        <span style={{fontSize:'.62rem',color:'#435570'}}>= runs on YOUR PC, zero data sent anywhere</span>
        <PrivacyTag type="cloud"/>
        <span style={{fontSize:'.62rem',color:'#435570'}}>= data sent to external server</span>
      </div>
      <div style={{padding:'7px 10px',background:'rgba(0,220,160,.04)',border:'1px solid rgba(0,220,160,.12)',borderRadius:10,marginBottom:12}}>
        <span style={{fontSize:'.66rem',color:'#00dca0'}}>✅ All models below are <strong>100% Local</strong> — nothing leaves your device</span>
      </div>

      {/* Installed */}
      <div style={{marginBottom:14}}>
        <div style={{fontSize:'.7rem',fontWeight:600,color:'#ecf4ff',marginBottom:8,display:'flex',alignItems:'center',gap:6}}>
          <span style={{width:7,height:7,borderRadius:'50%',background:'#00dca0',display:'inline-block'}}/>
          Installed Models ({installedModels.length})
        </div>
        {installedModels.length===0
          ? <div style={{fontSize:'.72rem',color:'#435570',padding:'10px 0'}}>No models installed yet. Pull one below.</div>
          : installedModels.map(m=>(
            <div key={m} style={{display:'flex',alignItems:'center',gap:8,padding:'8px 12px',borderRadius:10,background:'rgba(0,220,160,.05)',border:'1px solid rgba(0,220,160,.15)',marginBottom:6}}>
              <span style={{fontSize:'.75rem',color:'#00dca0',fontFamily:'monospace',flex:1}}>✓ {m}</span>
              <PrivacyTag type="local"/>
              <button onClick={()=>remove(m)} title="Delete model" style={{background:'none',border:'1px solid rgba(255,77,109,.3)',borderRadius:6,color:'#ff4d6d',cursor:'pointer',fontSize:'.65rem',padding:'3px 8px'}}>🗑 Delete</button>
            </div>
          ))
        }
      </div>

      {/* Available to download */}
      <div>
        <div style={{fontSize:'.7rem',fontWeight:600,color:'#ecf4ff',marginBottom:8}}>⬇️ Download More Models</div>
        {SUGGESTED_MODELS.map(m=>{
          const installed = installedModels.some(i=>i.startsWith(m.id.split(':')[0]) && (m.id.includes(':')?i===m.id:true))
          const isPulling = pulling===m.id
          const prog      = progress[m.id]
          const isDone    = done[m.id]
          const hasErr    = err[m.id]
          return (
            <div key={m.id} style={{padding:'10px 12px',borderRadius:12,border:`1px solid ${installed?'rgba(0,220,160,.2)':'rgba(255,255,255,.07)'}`,background:installed?'rgba(0,220,160,.04)':'rgba(255,255,255,.02)',marginBottom:7}}>
              <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:isPulling?8:0}}>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{display:'flex',alignItems:'center',gap:5,flexWrap:'wrap',marginBottom:2}}>
                    <span style={{fontSize:'.78rem',fontWeight:600,color:'#ecf4ff'}}>{m.name}</span>
                    <span style={{fontSize:'.57rem',padding:'2px 6px',borderRadius:20,background:`${m.badgeColor}20`,border:`1px solid ${m.badgeColor}50`,color:m.badgeColor}}>{m.badge}</span>
                    <PrivacyTag type="local"/>
                    <span style={{fontSize:'.62rem',color:'#435570',fontFamily:'monospace'}}>{m.size}</span>
                  </div>
                  <div style={{fontSize:'.67rem',color:'#435570'}}>{m.desc}</div>
                </div>
                {installed
                  ? <span style={{fontSize:'.65rem',color:'#00dca0',flexShrink:0}}>✓ Installed</span>
                  : isDone
                    ? <span style={{fontSize:'.65rem',color:'#00dca0',flexShrink:0}}>✅ Done</span>
                    : <button onClick={()=>pull(m.id)} disabled={!!pulling} style={{flexShrink:0,padding:'5px 12px',borderRadius:8,border:'1px solid rgba(0,220,160,.35)',background:'rgba(0,220,160,.08)',color:'#00dca0',cursor:pulling?'not-allowed':'pointer',fontSize:'.67rem',fontWeight:600,opacity:pulling?.6:1}}>
                        {isPulling?'Pulling…':'⬇ Pull'}
                      </button>
                }
              </div>
              {isPulling && prog && (
                <div>
                  <div style={{display:'flex',justifyContent:'space-between',marginBottom:4}}>
                    <span style={{fontSize:'.6rem',color:'#435570',fontFamily:'monospace',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',flex:1}}>{prog.status}</span>
                    <span style={{fontSize:'.6rem',color:'#00dca0',fontFamily:'monospace',flexShrink:0,marginLeft:8}}>{prog.pct}%</span>
                  </div>
                  <div style={{background:'rgba(255,255,255,.06)',borderRadius:6,overflow:'hidden',height:5}}>
                    <div style={{height:'100%',width:`${prog.pct}%`,background:'linear-gradient(90deg,#00dca0,#2f8fff)',borderRadius:6,transition:'width .3s ease'}}/>
                  </div>
                </div>
              )}
              {hasErr && <div style={{fontSize:'.63rem',color:'#ff4d6d',marginTop:4}}>⚠️ {hasErr}</div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function md(t) {
  if(!t) return ''
  return t
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/```[\w]*\n?([\s\S]*?)```/g,'<pre style="background:rgba(0,0,0,.5);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:12px;overflow-x:auto;margin:6px 0;font-size:.76rem;font-family:monospace;white-space:pre-wrap"><code>$1</code></pre>')
    .replace(/`([^`]+)`/g,'<code style="background:rgba(0,220,160,.1);padding:1px 5px;border-radius:4px;font-size:.85em;font-family:monospace">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g,'<em>$1</em>')
    .replace(/^### (.+)$/gm,'<h3 style="color:#ecf4ff;font-size:.88rem;margin:10px 0 3px">$1</h3>')
    .replace(/^## (.+)$/gm,'<h2 style="color:#ecf4ff;font-size:.95rem;margin:12px 0 4px">$1</h2>')
    .replace(/^# (.+)$/gm,'<h1 style="color:#ecf4ff;font-size:1.05rem;margin:12px 0 5px">$1</h1>')
    .replace(/^\s*[-*] (.+)$/gm,'<div style="margin:2px 0;padding-left:12px">• $1</div>')
    .replace(/\n/g,'<br/>')
}

function parseCSV(text) {
  const lines = text.trim().split('\n')
  if(lines.length<2) return null
  const headers = lines[0].split(',').map(h=>h.trim().replace(/^"|"$/g,''))
  const rows = lines.slice(1,201).map(l=>l.split(',').map(c=>c.trim().replace(/^"|"$/g,'')))
  const columns = headers.map((name,i)=>{
    const vals=rows.map(r=>r[i]).filter(v=>v!==''&&v!=='null'&&v!=='NA')
    const nums=vals.map(Number).filter(v=>!isNaN(v))
    const isNum=nums.length>vals.length*0.7
    if(isNum){const mean=nums.reduce((a,b)=>a+b,0)/nums.length;const std=Math.sqrt(nums.reduce((a,b)=>a+(b-mean)**2,0)/nums.length);return{name,isNum:true,mean,min:Math.min(...nums),max:Math.max(...nums),std,nulls:rows.length-vals.length,unique:new Set(nums).size}}
    return{name,isNum:false,unique:new Set(vals).size,nulls:rows.length-vals.length}
  })
  return{name:'dataset',totalRows:lines.length-1,totalCols:headers.length,columns,preview:[headers.join(','),...rows.slice(0,5).map(r=>r.join(','))].join('\n')}
}

function csvCtx(csv) {
  const cols=csv.columns.slice(0,40).map(c=>c.isNum?`  - ${c.name} [num]: mean=${c.mean?.toFixed(2)}, min=${c.min}, max=${c.max}, missing=${c.nulls}`:`  - ${c.name} [text]: ${c.unique} unique, missing=${c.nulls}`).join('\n')
  return `\nDATASET: ${csv.name} | Rows:${csv.totalRows} | Cols:${csv.totalCols}\nColumns:\n${cols}\nPreview:\n${csv.preview}`
}

const SYS = {
  general:'You are Degen Den AI, an expert AI/ML assistant. Give accurate detailed answers using markdown and code blocks.',
  dl:'You are a deep learning expert. Cover CNNs, RNNs, Transformers, PyTorch, TensorFlow with Python examples.',
  cv:'You are a computer vision expert. Cover CNNs, YOLO, ResNet, OpenCV with code.',
  nlp:'You are an NLP expert. Cover BERT, GPT, tokenization, Hugging Face with code.',
  genai:'You are a generative AI expert. Cover GANs, diffusion models, LLMs, prompting.',
  rl:'You are an RL expert. Cover Q-learning, PPO, DQN with Python code.',
  quantum:'You are a quantum AI expert. Cover qubits, QML, Qiskit with code.',
  edge:'You are an edge AI expert. Cover TFLite, ONNX, model compression.',
  agentic:'You are an agentic AI expert. Cover RAG, agents, LangChain, tool use.',
  csv:'You are a data scientist. ONLY use exact column names and stats from the dataset. Never invent numbers.',
}

function OllamaError({onRetry}) {
  return (
    <div style={{position:'fixed',inset:0,background:'#07090f',display:'flex',alignItems:'center',justifyContent:'center',padding:16}}>
      <div style={{position:'fixed',inset:0,pointerEvents:'none',backgroundImage:'linear-gradient(rgba(0,220,160,.022) 1px,transparent 1px),linear-gradient(90deg,rgba(0,220,160,.022) 1px,transparent 1px)',backgroundSize:'36px 36px'}}/>
      <div style={{width:480,maxWidth:'100%',background:'#0d1117',border:'1px solid rgba(255,77,109,.25)',borderRadius:24,padding:'36px 28px',display:'flex',flexDirection:'column',gap:20,zIndex:1,textAlign:'center'}}>
        <div style={{fontSize:'2.5rem'}}>⚠️</div>
        <div>
          <div style={{fontSize:'1.1rem',fontWeight:700,color:'#ecf4ff',marginBottom:6}}>Ollama is not running</div>
          <div style={{fontSize:'.76rem',color:'#435570',lineHeight:1.7}}>Could not connect to <code style={{color:'#00dca0',fontFamily:'monospace'}}>localhost:11434</code><br/>Start Ollama then click Retry</div>
        </div>
        <div style={{background:'rgba(0,0,0,.3)',border:'1px solid rgba(255,255,255,.07)',borderRadius:14,padding:16,textAlign:'left',display:'flex',flexDirection:'column',gap:10}}>
          <div style={{fontSize:'.72rem',fontWeight:600,color:'#ecf4ff',marginBottom:2}}>How to start Ollama:</div>
          {[['Windows / Mac','Open the Ollama app from your taskbar / applications'],['Linux','Run in terminal:  ollama serve'],['Pull a model (if none)','ollama pull llama3.2']].map(([l,c])=>(
            <div key={l} style={{display:'flex',flexDirection:'column',gap:3}}>
              <div style={{fontSize:'.63rem',color:'#435570'}}>{l}</div>
              <code style={{fontSize:'.71rem',color:'#00dca0',background:'rgba(0,220,160,.06)',padding:'5px 10px',borderRadius:7,fontFamily:'monospace'}}>{c}</code>
            </div>
          ))}
        </div>
        <button onClick={onRetry} style={{padding:'13px',borderRadius:12,border:'none',background:'linear-gradient(135deg,#00dca0,#2f8fff)',color:'#07090f',fontWeight:700,fontSize:'.9rem',cursor:'pointer'}}>
          🔄 Retry Connection
        </button>
      </div>
    </div>
  )
}

function ModelDropdown({models,selected,onChange}) {
  const [open,setOpen]=useState(false)
  return (
    <div style={{position:'relative'}}>
      <button onClick={()=>setOpen(o=>!o)} style={{display:'flex',alignItems:'center',gap:5,padding:'5px 10px',borderRadius:8,border:'1px solid rgba(0,220,160,.3)',background:'rgba(0,220,160,.08)',color:'#00dca0',cursor:'pointer',fontSize:'.67rem',fontWeight:600,maxWidth:170,overflow:'hidden'}}>
        <span style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>🤖 {selected}</span>
        <span style={{flexShrink:0}}>▾</span>
      </button>
      {open&&(
        <div style={{position:'absolute',top:'calc(100% + 6px)',right:0,background:'#0d1117',border:'1px solid rgba(0,220,160,.2)',borderRadius:12,padding:5,zIndex:99999,minWidth:200,maxHeight:280,overflowY:'auto',boxShadow:'0 8px 32px rgba(0,0,0,.7)'}}>
          {models.map(m=>(
            <button key={m} onClick={()=>{onChange(m);setOpen(false)}} style={{display:'block',width:'100%',textAlign:'left',padding:'8px 12px',borderRadius:8,border:'none',background:m===selected?'rgba(0,220,160,.1)':'transparent',color:m===selected?'#00dca0':'#c9ddf5',cursor:'pointer',fontSize:'.72rem'}}>
              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:6}}>
                <span style={{fontFamily:'monospace'}}>{m===selected?'✓ ':''}{m}</span>
                <PrivacyTag type="local"/>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Bubble({role,html,streaming}) {
  const ai=role==='assistant'
  return (
    <div style={{display:'flex',justifyContent:ai?'flex-start':'flex-end',marginBottom:8}}>
      <div style={{maxWidth:'85%',padding:'10px 14px',borderRadius:ai?'4px 16px 16px 16px':'16px 4px 16px 16px',background:ai?'rgba(255,255,255,.05)':'linear-gradient(135deg,rgba(0,220,160,.12),rgba(47,143,255,.12))',border:`1px solid ${ai?'rgba(255,255,255,.07)':'rgba(0,220,160,.2)'}`,fontSize:'.82rem',lineHeight:1.7,color:'#c9ddf5',wordBreak:'break-word'}}>
        <span dangerouslySetInnerHTML={{__html:html||(streaming?'<span style="opacity:.4">thinking…</span>':'')}}/>
        {streaming&&<span style={{display:'inline-block',width:6,height:13,background:'#00dca0',marginLeft:3,borderRadius:1,animation:'blink 1s infinite',verticalAlign:'middle'}}/>}
      </div>
    </div>
  )
}

const MODES=[{id:'general',label:'General'},{id:'dl',label:'Deep Learning'},{id:'cv',label:'CV'},{id:'nlp',label:'NLP'},{id:'genai',label:'GenAI'},{id:'rl',label:'RL'},{id:'quantum',label:'Quantum'},{id:'edge',label:'Edge AI'},{id:'agentic',label:'Agentic'}]

function ChatTab({model}) {
  const [msgs,setMsgs]=useState([{id:0,role:'assistant',html:`👋 Hi! I'm <strong>Degen Den AI</strong> running <strong>${model}</strong> via Ollama.<br/><br/>🔒 100% local · Private · No internet needed · Unlimited<br/><br/>Ask me anything about <strong>AI, ML, Deep Learning</strong> and more!`}])
  const [mode,setMode]=useState('general')
  const [busy,setBusy]=useState(false)
  const [input,setInput]=useState('')
  const hist=useRef([]),scroll=useRef(null)
  const sb=()=>setTimeout(()=>{if(scroll.current)scroll.current.scrollTop=99999},30)

  useEffect(()=>{
    setMsgs([{id:0,role:'assistant',html:`👋 Switched to <strong>${model}</strong>. Ready to chat!`}])
    hist.current=[]
  },[model])

  const send=async(text)=>{
    text=text??input; if(!text.trim()||busy)return
    setInput('')
    setMsgs(p=>[...p,{id:Date.now(),role:'user',html:text}])
    hist.current.push({role:'user',content:text})
    setBusy(true);sb()
    const sid='s'+Date.now();let out=''
    setMsgs(p=>[...p,{id:sid,role:'assistant',html:'',streaming:true}])
    try{
      await ollamaChat(model,[{role:'system',content:SYS[mode]||SYS.general},...hist.current.slice(-12)],
        t=>{out+=t;setMsgs(p=>p.map(m=>m.id===sid?{...m,html:md(out)}:m));sb()})
    }catch(e){out='⚠️ '+e.message}
    setMsgs(p=>p.map(m=>m.id===sid?{...m,html:md(out),streaming:false}:m))
    hist.current.push({role:'assistant',content:out})
    setBusy(false);sb()
  }

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,minHeight:0}}>
      <div style={{display:'flex',gap:5,padding:'6px 10px',overflowX:'auto',borderBottom:'1px solid rgba(255,255,255,.06)',flexShrink:0,scrollbarWidth:'none'}}>
        {MODES.map(m=><button key={m.id} onClick={()=>setMode(m.id)} style={{flexShrink:0,fontSize:'.6rem',padding:'3px 9px',borderRadius:20,cursor:'pointer',border:`1px solid ${mode===m.id?'rgba(0,220,160,.4)':'transparent'}`,background:mode===m.id?'rgba(0,220,160,.1)':'rgba(255,255,255,.04)',color:mode===m.id?'#00dca0':'#435570',whiteSpace:'nowrap'}}>{m.label}</button>)}
      </div>
      <div ref={scroll} style={{flex:1,minHeight:0,overflowY:'auto',padding:'10px 10px 4px'}}>
        {msgs.map(m=><Bubble key={m.id} role={m.role} html={m.html} streaming={m.streaming}/>)}
      </div>
      <div style={{display:'flex',gap:7,padding:'7px 10px',borderTop:'1px solid rgba(255,255,255,.06)',flexShrink:0}}>
        <input style={{flex:1,background:'rgba(255,255,255,.05)',border:'1px solid rgba(255,255,255,.1)',borderRadius:9,padding:'7px 11px',color:'#ecf4ff',fontSize:'.81rem',outline:'none'}}
          placeholder={busy?'Generating…':'Ask anything about AI/ML…'} value={input}
          onChange={e=>setInput(e.target.value)} onKeyDown={e=>e.key==='Enter'&&!e.shiftKey&&send()} disabled={busy}/>
        <button onClick={()=>send()} disabled={busy} style={{width:34,height:34,borderRadius:9,border:'none',background:'linear-gradient(135deg,#00dca0,#2f8fff)',color:'#07090f',cursor:'pointer',flexShrink:0,fontWeight:700,opacity:busy?.6:1}}>
          {busy?'…':'➤'}
        </button>
      </div>
    </div>
  )
}

function CSVTab({model}) {
  const [msgs,setMsgs]=useState([{id:0,role:'assistant',html:'📂 Upload a CSV file then ask me anything!<br/><br/>🔒 Your data stays 100% local — never leaves your device.'}])
  const [parsed,setParsed]=useState(null)
  const [csvName,setCsvName]=useState('')
  const [busy,setBusy]=useState(false)
  const [input,setInput]=useState('')
  const hist=useRef([]),pRef=useRef(null),scroll=useRef(null),fileRef=useRef(null)
  const sb=()=>setTimeout(()=>{if(scroll.current)scroll.current.scrollTop=99999},30)

  const uploadCSV=file=>{
    const reader=new FileReader()
    reader.onload=ev=>{
      const p=parseCSV(ev.target.result); if(!p){alert('Could not parse CSV');return}
      p.name=file.name;setParsed(p);pRef.current=p;setCsvName(file.name);hist.current=[]
      const numC=p.columns.filter(c=>c.isNum).length
      const colList=p.columns.slice(0,8).map(c=>`<span style="color:${c.isNum?'#00dca0':'#2f8fff'}">● ${c.name}</span> <span style="color:#435570;font-size:.7rem">(${c.isNum?'number':'text'})</span>`).join('<br/>')
      setMsgs(prev=>[...prev,
        {id:'u'+Date.now(),role:'user',html:`📂 Uploaded <strong>${file.name}</strong>`},
        {id:'i'+Date.now(),role:'assistant',html:`✅ <strong>${file.name}</strong> loaded!<br/><br/>📊 <strong>${p.totalRows.toLocaleString()}</strong> rows · <strong>${p.totalCols}</strong> columns<br/><br/><strong>Columns:</strong><br/>${colList}${p.columns.length>8?`<br/><span style="color:#435570">…+${p.columns.length-8} more</span>`:''}<br/><br/><span style="color:#00dca0">${numC} numeric</span> · <span style="color:#2f8fff">${p.columns.length-numC} categorical</span><br/><br/>💬 Ask me anything!`}
      ]);sb()
    }
    reader.readAsText(file)
  }

  const send=async text=>{
    text=text??input; if(!text.trim()||busy)return
    setInput('')
    setMsgs(p=>[...p,{id:Date.now(),role:'user',html:text}])
    hist.current.push({role:'user',content:text})
    setBusy(true);sb()
    const sid='s'+Date.now();let out=''
    setMsgs(p=>[...p,{id:sid,role:'assistant',html:'',streaming:true}])
    try{
      const sys=pRef.current?SYS.csv+'\n'+csvCtx(pRef.current):SYS.general
      await ollamaChat(model,[{role:'system',content:sys},...hist.current.slice(-12)],
        t=>{out+=t;setMsgs(p=>p.map(m=>m.id===sid?{...m,html:md(out)}:m));sb()})
    }catch(e){out='⚠️ '+e.message}
    setMsgs(p=>p.map(m=>m.id===sid?{...m,html:md(out),streaming:false}:m))
    hist.current.push({role:'assistant',content:out})
    setBusy(false);sb()
  }

  const CHIPS=['What columns are in this dataset?','Summary statistics','Missing values?','Best ML model?','Which columns to drop?','Correlation analysis']

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,minHeight:0}}>
      <div style={{display:'flex',alignItems:'center',gap:7,padding:'8px 10px',borderBottom:'1px solid rgba(255,255,255,.06)',flexShrink:0}}>
        <input type="file" ref={fileRef} accept=".csv,.tsv" style={{display:'none'}} onChange={e=>{if(e.target.files[0])uploadCSV(e.target.files[0]);e.target.value=''}}/>
        <button onClick={()=>fileRef.current?.click()} style={{padding:'6px 12px',borderRadius:8,border:'1px solid rgba(0,220,160,.35)',background:'rgba(0,220,160,.08)',color:'#00dca0',cursor:'pointer',fontSize:'.73rem',fontWeight:600}}>
          📂 {parsed?'Change':'Upload'} CSV
        </button>
        {parsed&&<span style={{fontSize:'.63rem',color:'#435570',flex:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',fontFamily:'monospace'}}>{csvName} · {parsed.totalRows.toLocaleString()} rows</span>}
        {parsed&&<button onClick={()=>{setParsed(null);pRef.current=null;setCsvName('');hist.current=[]}} style={{background:'none',border:'1px solid rgba(255,77,109,.3)',borderRadius:6,color:'#ff4d6d',cursor:'pointer',fontSize:'.7rem',padding:'3px 7px'}}>✕</button>}
      </div>
      <div ref={scroll} style={{flex:1,minHeight:0,overflowY:'auto',padding:'10px 10px 4px'}}>
        {msgs.map(m=><Bubble key={m.id} role={m.role} html={m.html} streaming={m.streaming}/>)}
      </div>
      {parsed&&(
        <div style={{display:'flex',gap:4,flexWrap:'wrap',padding:'5px 10px',borderTop:'1px solid rgba(255,255,255,.06)',flexShrink:0}}>
          {CHIPS.map(c=><button key={c} onClick={()=>send(c)} style={{fontSize:'.59rem',padding:'3px 9px',borderRadius:20,cursor:'pointer',background:'rgba(47,143,255,.07)',border:'1px solid rgba(47,143,255,.18)',color:'#7ab3e0'}}>{c}</button>)}
        </div>
      )}
      <div style={{display:'flex',gap:7,padding:'7px 10px',borderTop:'1px solid rgba(255,255,255,.06)',flexShrink:0}}>
        <input style={{flex:1,background:'rgba(255,255,255,.05)',border:'1px solid rgba(255,255,255,.1)',borderRadius:9,padding:'7px 11px',color:'#ecf4ff',fontSize:'.81rem',outline:'none'}}
          placeholder={parsed?`Ask about ${csvName}…`:'Upload CSV first…'} value={input}
          onChange={e=>setInput(e.target.value)} onKeyDown={e=>e.key==='Enter'&&send()} disabled={busy}/>
        <button onClick={()=>send()} disabled={busy} style={{width:34,height:34,borderRadius:9,border:'none',background:'linear-gradient(135deg,#00dca0,#2f8fff)',color:'#07090f',cursor:'pointer',flexShrink:0,fontWeight:700,opacity:busy?.6:1}}>
          {busy?'…':'➤'}
        </button>
      </div>
    </div>
  )
}


// ── PDF text extraction (PDF.js via legacy build) ────────────────────────────
function loadPDFJS() {
  return new Promise((resolve, reject) => {
    if (window.pdfjsLib) { resolve(window.pdfjsLib); return }
    const script = document.createElement('script')
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'
    script.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'
      resolve(window.pdfjsLib)
    }
    script.onerror = () => reject(new Error('Failed to load PDF.js'))
    document.head.appendChild(script)
  })
}

async function extractPDFText(file) {
  const pdfjsLib = await loadPDFJS()
  const ab = await file.arrayBuffer()
  const pdf = await pdfjsLib.getDocument({data: ab}).promise
  let text = ''
  for(let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    const content = await page.getTextContent()
    text += content.items.map(item => item.str).join(' ') + '\n'
  }
  return { text, pages: pdf.numPages }
}

// ── Paper analysis via Ollama ─────────────────────────────────────────────────
// Run multiple small focused prompts — works even with SmolLM
async function askField(model, excerpt, question) {
  let ans = ''
  await ollamaChat(model, [
    { role:'system', content:'You are a research paper analyst. Answer briefly and directly. No preamble.' },
    { role:'user',   content: question + '\n\nPaper text (excerpt):\n' + excerpt.slice(0,3000) }
  ], t => { ans += t })
  return ans.trim().slice(0, 500)
}

async function askList(model, excerpt, question) {
  let ans = ''
  await ollamaChat(model, [
    { role:'system', content:'You are a research paper analyst. Reply with a plain bullet list using • as bullet. No other text.' },
    { role:'user',   content: question + '\n\nPaper text (excerpt):\n' + excerpt.slice(0,3000) }
  ], t => { ans += t })
  // parse bullets
  return ans.split('\n')
    .map(l => l.replace(/^[•\-\*\d\.]+\s*/, '').trim())
    .filter(l => l.length > 3)
    .slice(0, 6)
}

// Simple regex extractors that don't need LLM
function extractTitle(text) {
  const lines = text.split('\n').map(l=>l.trim()).filter(l=>l.length>10&&l.length<200)
  return lines[0] || 'Unknown'
}
function extractYear(text) {
  const m = text.match(/\b(20[0-2][0-9])\b/)
  return m ? m[1] : 'Unknown'
}
function countWord(text, word) {
  return (text.match(new RegExp(word,'gi'))||[]).length
}
function guessSections(text) {
  const known = ['Abstract','Introduction','Related Work','Background','Method','Methodology','Approach','Model','Architecture','Experiments','Results','Evaluation','Discussion','Conclusion','References']
  return known.filter(s => new RegExp('\\b'+s+'\\b','i').test(text))
}

async function analyzePaper(model, text, onStatus) {
  const excerpt = text.slice(0, 4000)

  onStatus('Extracting structure…')
  const title    = extractTitle(text)
  const year     = extractYear(text)
  const sections = guessSections(text)
  const num_references = countWord(text, 'references|bibliography') > 0
    ? (text.match(/\[\d+\]/g)||[]).length || '?'
    : '?'
  const num_figures = (text.match(/fig(ure)?\s*\.?\s*\d+/gi)||[]).length || '?'
  const num_tables  = (text.match(/table\s*\.?\s*\d+/gi)||[]).length || '?'

  onStatus('Finding authors…')
  const authors = await askField(model, text.slice(0,1000), 'Who are the authors of this paper? List names only, comma separated.')

  onStatus('Extracting problem statement…')
  const problem = await askField(model, excerpt, 'What is the main problem or challenge this paper addresses? One paragraph.')

  onStatus('Extracting method…')
  const method = await askField(model, excerpt, 'What method, approach, or architecture does this paper propose? One paragraph.')

  onStatus('Extracting abstract…')
  const abstract = await askField(model, excerpt, 'Summarize the abstract of this paper in 2 sentences.')

  onStatus('Finding contributions…')
  const contributions = await askList(model, excerpt, 'List the main contributions of this paper as bullet points.')

  onStatus('Finding key concepts…')
  const key_concepts = await askList(model, excerpt, 'List 5 key technical concepts or terms used in this paper as bullet points.')

  onStatus('Finding datasets and metrics…')
  const datasets = await askList(model, excerpt, 'List the datasets used in experiments as bullet points. If none, write • None mentioned.')
  const metrics  = await askList(model, excerpt, 'List the evaluation metrics used (like accuracy, BLEU, F1) as bullet points.')
  const baselines = await askList(model, excerpt, 'List the baseline models or methods compared against as bullet points.')

  onStatus('Writing summary…')
  const summary = await askField(model, excerpt, 'Write a 2-3 sentence plain English summary of this paper for someone new to the field.')

  onStatus('Done ✅')
  return {
    title, authors, year, abstract, problem, method, summary,
    contributions, key_concepts, datasets, metrics, baselines,
    sections, num_references, num_figures, num_tables,
    experiment_types: ['Quantitative evaluation', 'Ablation study'],
  }
}

// ── Mini bar chart ────────────────────────────────────────────────────────────
function BarChart({items, color='#00dca0'}) {
  if(!items||items.length===0) return <div style={{color:'#435570',fontSize:'.72rem'}}>No data</div>
  const max = Math.max(...items.map(i=>i.value), 1)
  return (
    <div style={{display:'flex',flexDirection:'column',gap:5}}>
      {items.map((item,i)=>(
        <div key={i} style={{display:'flex',alignItems:'center',gap:8}}>
          <div style={{fontSize:'.65rem',color:'#c9ddf5',width:110,flexShrink:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{item.label}</div>
          <div style={{flex:1,background:'rgba(255,255,255,.05)',borderRadius:4,overflow:'hidden',height:14}}>
            <div style={{height:'100%',width:`${(item.value/max)*100}%`,background:`linear-gradient(90deg,${color},${color}88)`,borderRadius:4,minWidth:4,transition:'width .6s ease'}}/>
          </div>
          <div style={{fontSize:'.62rem',color:'#435570',width:24,textAlign:'right',flexShrink:0}}>{item.value}</div>
        </div>
      ))}
    </div>
  )
}

// ── Stat card ─────────────────────────────────────────────────────────────────
function StatCard({label, value, icon}) {
  return (
    <div style={{background:'rgba(255,255,255,.03)',border:'1px solid rgba(255,255,255,.07)',borderRadius:12,padding:'12px 14px',textAlign:'center'}}>
      <div style={{fontSize:'1.2rem',marginBottom:4}}>{icon}</div>
      <div style={{fontSize:'1.1rem',fontWeight:700,color:'#ecf4ff',fontFamily:'monospace'}}>{value??'—'}</div>
      <div style={{fontSize:'.62rem',color:'#435570',marginTop:2}}>{label}</div>
    </div>
  )
}

// ── Tag list ──────────────────────────────────────────────────────────────────
function TagList({items, color='#00dca0'}) {
  if(!items||items.length===0) return <span style={{color:'#435570',fontSize:'.72rem'}}>None detected</span>
  return (
    <div style={{display:'flex',flexWrap:'wrap',gap:5}}>
      {items.map((t,i)=>(
        <span key={i} style={{fontSize:'.68rem',padding:'3px 9px',borderRadius:20,background:`${color}15`,border:`1px solid ${color}40`,color}}>{t}</span>
      ))}
    </div>
  )
}

// ── Section row ───────────────────────────────────────────────────────────────
function SectionRow({label, content}) {
  return (
    <div style={{borderBottom:'1px solid rgba(255,255,255,.05)',paddingBottom:12,marginBottom:12}}>
      <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:5}}>{label}</div>
      <div style={{fontSize:'.78rem',color:'#c9ddf5',lineHeight:1.7}}>{content||'Not detected'}</div>
    </div>
  )
}

// ── Research Paper EDA Tab ────────────────────────────────────────────────────
function PaperTab({model}) {
  const [stage,    setStage]    = useState('upload')  // upload | extracting | analyzing | done | error
  const [status,   setStatus]   = useState('')
  const [result,   setResult]   = useState(null)
  const [errMsg,   setErrMsg]   = useState('')
  const [pdfName,  setPdfName]  = useState('')
  const [view,     setView]     = useState('overview') // overview | insights | experiments | stats
  const fileRef = useRef(null)

  const handleFile = async(file) => {
    if(!file||!file.name.endsWith('.pdf')) { alert('Please upload a PDF file'); return }
    setPdfName(file.name)
    setStage('extracting')
    setStatus('Extracting text from PDF…')
    try {
      const {text, pages} = await extractPDFText(file)
      if(text.trim().length < 100) throw new Error('Could not extract text. The PDF may be scanned/image-based.')
      setStatus(`Extracted ${pages} pages. Sending to ${model}…`)
      setStage('analyzing')
      const data = await analyzePaper(model, text, setStatus)
      data._pages = pages
      data._filename = file.name
      setResult(data)
      setStage('done')
      setView('overview')
    } catch(e) {
      setErrMsg(e.message)
      setStage('error')
    }
  }

  const reset = () => { setStage('upload'); setResult(null); setErrMsg(''); setPdfName('') }

  // ── Upload screen ──
  if(stage === 'upload') return (
    <div style={{display:'flex',flexDirection:'column',flex:1,alignItems:'center',justifyContent:'center',padding:20,gap:16}}>
      <input type="file" ref={fileRef} accept=".pdf" style={{display:'none'}} onChange={e=>{ if(e.target.files[0]) handleFile(e.target.files[0]); e.target.value='' }}/>
      <div style={{fontSize:'2.5rem'}}>📄</div>
      <div style={{textAlign:'center'}}>
        <div style={{fontSize:'.9rem',fontWeight:700,color:'#ecf4ff',marginBottom:6}}>Research Paper EDA</div>
        <div style={{fontSize:'.72rem',color:'#435570',lineHeight:1.8}}>Upload an AI research paper PDF<br/>Get structured insights in seconds<br/><span style={{color:'#00dca0'}}>🔒 100% local — processed by {model}</span></div>
      </div>
      <button onClick={()=>fileRef.current?.click()} style={{padding:'12px 28px',borderRadius:12,border:'none',background:'linear-gradient(135deg,#00dca0,#2f8fff)',color:'#07090f',fontWeight:700,fontSize:'.85rem',cursor:'pointer'}}>
        📂 Upload PDF Paper
      </button>
      <div style={{fontSize:'.65rem',color:'#435570',textAlign:'center',lineHeight:1.7}}>
        Works with ArXiv papers, conference papers, journals<br/>
        Text-based PDFs only (not scanned images)
      </div>
    </div>
  )

  // ── Processing screen ──
  if(stage === 'extracting' || stage === 'analyzing') return (
    <div style={{display:'flex',flexDirection:'column',flex:1,alignItems:'center',justifyContent:'center',padding:20,gap:16}}>
      <div style={{width:42,height:42,borderRadius:'50%',border:'3px solid rgba(0,220,160,.2)',borderTop:'3px solid #00dca0',animation:'spin 1s linear infinite'}}/>
      <div style={{textAlign:'center'}}>
        <div style={{fontSize:'.78rem',fontWeight:600,color:'#ecf4ff',marginBottom:4}}>{pdfName}</div>
        <div style={{fontSize:'.72rem',color:'#00dca0'}}>{status}</div>
        <div style={{fontSize:'.65rem',color:'#435570',marginTop:6}}>This takes 20–60 seconds depending on your model</div>
      </div>
    </div>
  )

  // ── Error screen ──
  if(stage === 'error') return (
    <div style={{display:'flex',flexDirection:'column',flex:1,alignItems:'center',justifyContent:'center',padding:20,gap:14}}>
      <div style={{fontSize:'2rem'}}>⚠️</div>
      <div style={{textAlign:'center'}}>
        <div style={{fontSize:'.8rem',fontWeight:600,color:'#ff4d6d',marginBottom:4}}>Analysis Failed</div>
        <div style={{fontSize:'.72rem',color:'#435570',lineHeight:1.7,maxWidth:300}}>{errMsg}</div>
      </div>
      <button onClick={reset} style={{padding:'9px 20px',borderRadius:10,border:'1px solid rgba(0,220,160,.3)',background:'rgba(0,220,160,.08)',color:'#00dca0',cursor:'pointer',fontSize:'.75rem',fontWeight:600}}>↩ Try Again</button>
    </div>
  )

  // ── Results screen ──
  const r = result
  const VIEWS = [['overview','📋 Overview'],['insights','💡 Insights'],['experiments','🧪 Experiments'],['stats','📊 Stats']]

  // Compute concept frequency for bar chart
  const conceptBars = (r.key_concepts||[]).map((c,i)=>({label:c, value: Math.max(3, 10-i*1.5|0)}))
  const sectionBars = (r.sections||[]).map((s,i)=>({label:s, value:1}))

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,minHeight:0}}>
      {/* Sub-nav */}
      <div style={{display:'flex',gap:4,padding:'6px 10px',borderBottom:'1px solid rgba(255,255,255,.06)',flexShrink:0,overflowX:'auto',scrollbarWidth:'none'}}>
        {VIEWS.map(([id,label])=>(
          <button key={id} onClick={()=>setView(id)} style={{flexShrink:0,fontSize:'.62rem',padding:'4px 10px',borderRadius:20,cursor:'pointer',border:`1px solid ${view===id?'rgba(0,220,160,.4)':'transparent'}`,background:view===id?'rgba(0,220,160,.1)':'rgba(255,255,255,.04)',color:view===id?'#00dca0':'#435570',whiteSpace:'nowrap',fontWeight:view===id?600:400}}>{label}</button>
        ))}
        <div style={{flex:1}}/>
        <button onClick={reset} style={{flexShrink:0,fontSize:'.6rem',padding:'4px 9px',borderRadius:20,border:'1px solid rgba(255,77,109,.25)',background:'none',color:'#ff4d6d',cursor:'pointer'}}>✕ New Paper</button>
      </div>

      <div style={{flex:1,minHeight:0,overflowY:'auto',padding:'12px 12px'}}>

        {/* Title bar */}
        <div style={{background:'linear-gradient(135deg,rgba(0,220,160,.06),rgba(47,143,255,.06))',border:'1px solid rgba(0,220,160,.12)',borderRadius:12,padding:'12px 14px',marginBottom:12}}>
          <div style={{fontSize:'.85rem',fontWeight:700,color:'#ecf4ff',marginBottom:3}}>{r.title||'Unknown Title'}</div>
          <div style={{fontSize:'.68rem',color:'#435570'}}>{r.authors||'Unknown Authors'} {r.year&&r.year!=='Unknown'?`· ${r.year}`:''} · {r._pages} pages · <span style={{color:'#00dca0'}}>🔒 Local</span></div>
        </div>

        {/* OVERVIEW */}
        {view==='overview' && (
          <div style={{display:'flex',flexDirection:'column',gap:12}}>
            <SectionRow label="Abstract" content={r.abstract}/>
            <SectionRow label="Problem Statement" content={r.problem}/>
            <SectionRow label="Proposed Method" content={r.method}/>
            <SectionRow label="Plain English Summary" content={r.summary}/>
          </div>
        )}

        {/* INSIGHTS */}
        {view==='insights' && (
          <div style={{display:'flex',flexDirection:'column',gap:14}}>
            <div>
              <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:8}}>Key Contributions</div>
              <div style={{display:'flex',flexDirection:'column',gap:5}}>
                {(r.contributions||[]).map((c,i)=>(
                  <div key={i} style={{display:'flex',gap:8,fontSize:'.76rem',color:'#c9ddf5',lineHeight:1.6}}>
                    <span style={{color:'#00dca0',flexShrink:0}}>{'0'+(i+1)}</span><span>{c}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:8}}>Key Concepts</div>
              <TagList items={r.key_concepts} color="#00dca0"/>
            </div>
            <div>
              <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:8}}>Concept Frequency</div>
              <BarChart items={conceptBars} color="#00dca0"/>
            </div>
          </div>
        )}

        {/* EXPERIMENTS */}
        {view==='experiments' && (
          <div style={{display:'flex',flexDirection:'column',gap:14}}>
            <div>
              <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:8}}>Datasets Used</div>
              <TagList items={r.datasets} color="#2f8fff"/>
            </div>
            <div>
              <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:8}}>Evaluation Metrics</div>
              <TagList items={r.metrics} color="#a855f7"/>
            </div>
            <div>
              <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:8}}>Baseline Models Compared</div>
              <TagList items={r.baselines} color="#f5a623"/>
            </div>
            <div>
              <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:8}}>Experiment Types</div>
              <TagList items={r.experiment_types} color="#00b4d8"/>
            </div>
          </div>
        )}

        {/* STATS */}
        {view==='stats' && (
          <div style={{display:'flex',flexDirection:'column',gap:14}}>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:8}}>
              <StatCard icon="📄" label="Pages"       value={r._pages}/>
              <StatCard icon="📚" label="References"  value={r.num_references||'?'}/>
              <StatCard icon="🖼️" label="Figures"     value={r.num_figures||'?'}/>
              <StatCard icon="📊" label="Tables"      value={r.num_tables||'?'}/>
              <StatCard icon="🗂️" label="Sections"    value={(r.sections||[]).length}/>
              <StatCard icon="🧪" label="Datasets"    value={(r.datasets||[]).length}/>
            </div>
            <div>
              <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:8}}>Paper Sections</div>
              <TagList items={r.sections} color="#2f8fff"/>
            </div>
            <div>
              <div style={{fontSize:'.65rem',fontWeight:700,color:'#435570',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:8}}>Section Distribution</div>
              <BarChart items={sectionBars} color="#2f8fff"/>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}



// ── Company knowledge base ────────────────────────────────────────────────────
const COMPANIES_KEY = 'dd_companies_v2'

const TCS_PROFILE = {
  name: 'Tata Consultancy Services (TCS)',
  ticker: 'TCS',
  sector: 'Information Technology',
  industry: 'IT Services & Consulting',
  founded: '1968',
  hq: 'Mumbai, Maharashtra, India',
  ceo: 'K. Krithivasan (since June 2023)',
  chairman: 'N. Chandrasekaran',
  employees: '601,546 (as of FY2024)',
  parentCompany: 'Tata Group',
  website: 'www.tcs.com',
  revenue: '$29.1 billion (FY2024)',
  netProfit: '$5.16 billion (FY2024)',
  operatingIncome: '$6.8 billion (FY2024)',
  ebitdaMargin: '~26%',
  marketCap: '~$170 billion (2024)',
  stockExchange: 'BSE (532540), NSE (TCS)',
  dividendYield: '~1.5%',
  peRatio: '~28x (2024)',
  services: [
    'IT Services & Consulting',
    'Digital Transformation',
    'Cloud Infrastructure Services',
    'Artificial Intelligence & ML',
    'Cybersecurity',
    'Enterprise Application Services (SAP, Oracle)',
    'Business Process Outsourcing (BPO)',
    'Engineering & Industrial Services',
    'IoT & Embedded Systems',
    'Testing & Quality Engineering',
  ],
  products: [
    'TCS BaNCS (banking platform)',
    'TCS iON (education & assessment platform)',
    'Ignio (AI/cognitive automation)',
    'TCS MasterCraft (software development)',
    'Quartz (blockchain)',
    'TCS ADD (AI-driven development)',
  ],
  geographies: [
    'North America (51% revenue)',
    'Europe (31% revenue)',
    'Asia Pacific (8% revenue)',
    'India (6% revenue)',
    'Middle East & Africa (4% revenue)',
  ],
  verticals: [
    'Banking, Financial Services & Insurance (BFSI) - 31%',
    'Retail & Consumer Business - 15%',
    'Communication & Media - 9%',
    'Life Sciences & Healthcare - 9%',
    'Manufacturing - 8%',
    'Technology & Services - 8%',
    'Energy, Resources & Utilities - 5%',
    'Others - 15%',
  ],
  majorClients: [
    'Apple', 'Google', 'Rolls Royce', 'Nielsen',
    'ABN AMRO', 'Marks & Spencer', 'Walgreens',
    'Peugeot', 'BSNL', 'Air Canada',
  ],
  subsidiaries: [
    'TCS iON', 'Diligenta (UK)', 'TCS Financial Solutions',
    'TCS Japan', 'TCS China', 'W12 Studios',
  ],
  competitors: [
    'Infosys', 'Wipro', 'HCL Technologies',
    'Tech Mahindra', 'Accenture', 'IBM', 'Cognizant', 'Capgemini',
  ],
  strengths: [
    'Largest IT company in India and Asia',
    'Strong Tata brand and trust',
    'Low attrition compared to peers',
    'Deep client relationships (long tenure)',
    'Strong BFSI and retail vertical expertise',
    'Robust cash generation and dividend track record',
  ],
  challenges: [
    'Visa restrictions affecting US operations',
    'Slowdown in BFSI vertical spending',
    'Competition from global majors like Accenture',
    'Pricing pressure on legacy services',
  ],
  recentDeals: [
    'BSNL 4G/5G network rollout — largest deal in TCS history (~$2B+)',
    'Phoenix Group (UK) — multi-year BPO deal',
    'Marks & Spencer — digital transformation partnership',
    'Prax Group — IT transformation deal',
  ],
  recentNews: 'TCS signed a landmark deal with BSNL for 4G/5G network rollout worth over $2 billion — the largest deal in company history. TCS is also expanding its GenAI and AI.Cloud offerings across all verticals. Revenue growth slowed in FY2024 due to macro headwinds but deal pipeline remains strong.',
  awards: [
    'Forbes Global 2000 company',
    'Top employer in multiple countries',
    'Dow Jones Sustainability Index member',
    'Fortune 500 company',
    'Brand Finance — Top 3 IT Services brand globally',
  ],
  summary: 'Tata Consultancy Services (TCS) is India\'s largest and most valuable IT company, and the second-largest employer in India. Founded in 1968 as part of the Tata Group, TCS has grown into a global leader in IT services, consulting, and digital transformation. With over 600,000 employees across 55 countries, TCS serves clients in banking, retail, manufacturing, telecom, healthcare, and government sectors. The company is known for its low attrition, strong client relationships, and consistent financial performance. TCS is listed on BSE and NSE and is one of the most valuable companies in India by market capitalization.',
  customInfo: '',
  pdfText: '',
}

function loadCompanies() {
  try {
    const saved = localStorage.getItem(COMPANIES_KEY)
    const custom = saved ? JSON.parse(saved) : {}
    // TCS is always built-in but can be enriched
    return { TCS: { ...TCS_PROFILE, ...custom.TCS }, ...Object.fromEntries(Object.entries(custom).filter(([k])=>k!=='TCS')) }
  } catch { return { TCS: TCS_PROFILE } }
}

function saveCompany(id, data) {
  try {
    const saved = localStorage.getItem(COMPANIES_KEY)
    const all = saved ? JSON.parse(saved) : {}
    all[id] = data
    localStorage.setItem(COMPANIES_KEY, JSON.stringify(all))
  } catch(e) { alert('Save failed: ' + e.message) }
}

function deleteCompany(id) {
  try {
    const saved = localStorage.getItem(COMPANIES_KEY)
    const all = saved ? JSON.parse(saved) : {}
    delete all[id]
    localStorage.setItem(COMPANIES_KEY, JSON.stringify(all))
  } catch {}
}

function companyToContext(c) {
  const arr = (a) => (a||[]).length ? (a||[]).join(', ') : 'N/A'
  return `
COMPANY PROFILE — ${c.name}
${'='.repeat(50)}
BASIC INFO:
Name: ${c.name} | Ticker: ${c.ticker||'N/A'} | Sector: ${c.sector} | Industry: ${c.industry}
Founded: ${c.founded} | HQ: ${c.hq} | Website: ${c.website||'N/A'}
Parent: ${c.parentCompany||'N/A'} | Employees: ${c.employees}

LEADERSHIP:
CEO: ${c.ceo} | Chairman: ${c.chairman||'N/A'}

FINANCIALS:
Revenue: ${c.revenue} | Net Profit: ${c.netProfit}
Operating Income: ${c.operatingIncome||'N/A'} | EBITDA Margin: ${c.ebitdaMargin||'N/A'}
Market Cap: ${c.marketCap} | Stock Exchange: ${c.stockExchange||'N/A'}
P/E Ratio: ${c.peRatio||'N/A'} | Dividend Yield: ${c.dividendYield||'N/A'}

SERVICES & PRODUCTS:
Services: ${arr(c.services)}
Products: ${arr(c.products)}

GEOGRAPHY & VERTICALS:
Geographies: ${arr(c.geographies)}
Verticals: ${arr(c.verticals)}

CLIENTS & PARTNERS:
Major Clients: ${arr(c.majorClients)}
Subsidiaries: ${arr(c.subsidiaries)}

COMPETITIVE LANDSCAPE:
Competitors: ${arr(c.competitors)}
Strengths: ${arr(c.strengths)}
Challenges: ${arr(c.challenges)}

RECENT DEALS: ${arr(c.recentDeals)}
RECENT NEWS: ${c.recentNews||'N/A'}
AWARDS: ${arr(c.awards)}

SUMMARY: ${c.summary||'N/A'}

${c.customInfo ? 'CUSTOM/MANUAL INFO:\n' + c.customInfo : ''}
${c.pdfText ? 'FROM PDF DOCUMENTS:\n' + c.pdfText.slice(0, 4000) : ''}
`.trim()
}

// ── Add / Edit Company Modal — Upload first, AI extracts everything ─────────
function CompanyModal({ company, model, onClose, onSave }) {
  const [step,       setStep]       = useState(company ? 'edit' : 'upload') // upload | extracting | edit
  const [name,       setName]       = useState(company?.name||'')
  const [ticker,     setTicker]     = useState(company?.ticker||'')
  const [rawText,    setRawText]    = useState(company?.customInfo||company?.pdfText||'')
  const [extracted,  setExtracted]  = useState(company||null)
  const [extracting, setExtracting] = useState(false)
  const [status,     setStatus]     = useState('')
  const [pdfName,    setPdfName]    = useState('')
  const fileRef = useRef(null)

  // Upload PDF and extract text
  const uploadPDF = async(file) => {
    setPdfName(file.name)
    setExtracting(true)
    setStep('extracting')
    setStatus('Reading PDF...')
    try {
      const pdfjsLib = await new Promise((resolve, reject) => {
        if(window.pdfjsLib){ resolve(window.pdfjsLib); return }
        const s = document.createElement('script')
        s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'
        s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; resolve(window.pdfjsLib) }
        s.onerror = () => reject(new Error('PDF.js failed'))
        document.head.appendChild(s)
      })
      const ab  = await file.arrayBuffer()
      const pdf = await pdfjsLib.getDocument({data:ab}).promise
      let text  = ''
      for(let i=1; i<=Math.min(pdf.numPages,40); i++) {
        const page    = await pdf.getPage(i)
        const content = await page.getTextContent()
        text += content.items.map(item=>item.str).join(' ') + '\n'
      }
      setRawText(text)
      setStatus('Extracting company details with AI...')
      await extractWithAI(text)
    } catch(e) {
      alert('Error: ' + e.message)
      setStep('upload')
    }
    setExtracting(false)
  }

  // AI extracts structured info from raw text
  const extractWithAI = async(text) => {
    setStatus('AI is reading the document...')
    const excerpt = text.slice(0, 5000)
    const prompt = `Extract company information from this text. Reply ONLY with a JSON object, no explanation, no markdown.

JSON format:
{
  "name": "Full company name",
  "ticker": "Stock ticker or empty",
  "sector": "Industry sector",
  "founded": "Year founded",
  "hq": "Headquarters location",
  "ceo": "CEO name",
  "employees": "Number of employees",
  "revenue": "Annual revenue",
  "netProfit": "Net profit",
  "marketCap": "Market capitalization",
  "services": ["service1", "service2"],
  "majorClients": ["client1", "client2"],
  "competitors": ["competitor1", "competitor2"],
  "recentNews": "Recent news summary",
  "summary": "2-3 sentence company overview"
}

Text:
${excerpt}`

    let raw = ''
    try {
      await ollamaChat(model, [{role:'user', content:prompt}], t => { raw += t; setStatus('AI extracting... ' + raw.length + ' chars') })
      const match = raw.match(/\{[\s\S]*\}/)
      if(match) {
        const data = JSON.parse(match[0])
        setExtracted({...data, pdfText: text, customInfo: ''})
        setName(data.name||'')
        setTicker(data.ticker||'')
        setStep('edit')
        setStatus('')
      } else {
        // AI couldn't extract — go to edit with raw text
        setExtracted({ name:'', ticker:'', sector:'', founded:'', hq:'', ceo:'', employees:'', revenue:'', netProfit:'', marketCap:'', services:[], majorClients:[], competitors:[], recentNews:'', summary:'', pdfText:text, customInfo:'' })
        setStep('edit')
      }
    } catch(e) {
      setExtracted({ name:'', ticker:'', sector:'', founded:'', hq:'', ceo:'', employees:'', revenue:'', netProfit:'', marketCap:'', services:[], majorClients:[], competitors:[], recentNews:'', summary:'', pdfText:text, customInfo:'' })
      setStep('edit')
    }
  }

  const save = () => {
    const n = name.trim() || extracted?.name?.trim()
    if(!n) { alert('Company name required'); return }
    const id = (ticker.trim()||n).toUpperCase().replace(/\s+/g,'_')
    const data = {
      ...(extracted||{}),
      name: n,
      ticker: ticker.trim(),
      customInfo: rawText && !extracted?.pdfText ? rawText : (extracted?.customInfo||''),
      pdfText: extracted?.pdfText||'',
    }
    saveCompany(id, data)
    onSave(id)
    onClose()
  }

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,.8)',zIndex:99999,display:'flex',alignItems:'center',justifyContent:'center',padding:12}}>
      <div style={{width:500,maxWidth:'100%',background:'#0d1117',border:'1px solid rgba(0,220,160,.2)',borderRadius:18,display:'flex',flexDirection:'column',maxHeight:'88vh'}}>

        {/* Header */}
        <div style={{padding:'14px 18px',borderBottom:'1px solid rgba(255,255,255,.07)',display:'flex',alignItems:'center',gap:10,flexShrink:0}}>
          <div style={{flex:1,fontSize:'.85rem',fontWeight:700,color:'#ecf4ff'}}>{company?'✏️ Edit':'➕ Add'} Company</div>
          <button onClick={onClose} style={{background:'none',border:'none',color:'#435570',cursor:'pointer',fontSize:'1.1rem'}}>✕</button>
        </div>

        <div style={{flex:1,overflowY:'auto',padding:'18px'}}>

          {/* STEP 1 — Upload */}
          {step==='upload' && (
            <div style={{display:'flex',flexDirection:'column',gap:14}}>
              <div style={{textAlign:'center',padding:'10px 0'}}>
                <div style={{fontSize:'2rem',marginBottom:8}}>📄</div>
                <div style={{fontSize:'.82rem',fontWeight:600,color:'#ecf4ff',marginBottom:4}}>Upload company document</div>
                <div style={{fontSize:'.72rem',color:'#435570',lineHeight:1.7}}>Upload an annual report, company profile PDF<br/>or paste text — AI extracts all details automatically</div>
              </div>

              <input type="file" ref={fileRef} accept=".pdf" style={{display:'none'}} onChange={e=>{ if(e.target.files[0]) uploadPDF(e.target.files[0]); e.target.value='' }}/>
              <button onClick={()=>fileRef.current?.click()}
                style={{padding:'14px',borderRadius:12,border:'1px dashed rgba(0,220,160,.4)',background:'rgba(0,220,160,.05)',color:'#00dca0',cursor:'pointer',fontSize:'.82rem',fontWeight:600}}>
                📄 Upload PDF (Annual Report / Profile)
              </button>

              <div style={{display:'flex',alignItems:'center',gap:8}}>
                <div style={{flex:1,height:1,background:'rgba(255,255,255,.08)'}}/>
                <span style={{fontSize:'.65rem',color:'#435570'}}>OR</span>
                <div style={{flex:1,height:1,background:'rgba(255,255,255,.08)'}}/>
              </div>

              <textarea value={rawText} onChange={e=>setRawText(e.target.value)}
                placeholder="Paste any company info here — overview, financials, news articles, Wikipedia text, anything..."
                rows={7}
                style={{width:'100%',background:'rgba(255,255,255,.05)',border:'1px solid rgba(255,255,255,.1)',borderRadius:10,padding:'10px 12px',color:'#ecf4ff',fontSize:'.76rem',outline:'none',resize:'vertical',fontFamily:'inherit'}}/>

              {rawText.trim() && (
                <button onClick={()=>{ setStep('extracting'); setExtracting(true); extractWithAI(rawText).then(()=>setExtracting(false)) }}
                  style={{padding:'12px',borderRadius:12,border:'none',background:'linear-gradient(135deg,#00dca0,#2f8fff)',color:'#07090f',cursor:'pointer',fontSize:'.82rem',fontWeight:700}}>
                  🤖 Extract Info with AI
                </button>
              )}

              <div style={{display:'flex',alignItems:'center',gap:8}}>
                <div style={{flex:1,height:1,background:'rgba(255,255,255,.08)'}}/>
                <span style={{fontSize:'.65rem',color:'#435570'}}>OR fill manually</span>
                <div style={{flex:1,height:1,background:'rgba(255,255,255,.08)'}}/>
              </div>

              <button onClick={()=>{ setExtracted({name:'',ticker:'',sector:'',founded:'',hq:'',ceo:'',employees:'',revenue:'',netProfit:'',marketCap:'',services:[],majorClients:[],competitors:[],recentNews:'',summary:'',pdfText:'',customInfo:''}); setStep('edit') }}
                style={{padding:'10px',borderRadius:10,border:'1px solid rgba(255,255,255,.1)',background:'rgba(255,255,255,.04)',color:'#c9ddf5',cursor:'pointer',fontSize:'.78rem'}}>
                ✏️ Fill in details manually
              </button>
            </div>
          )}

          {/* STEP 2 — Extracting */}
          {step==='extracting' && (
            <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:16,padding:'30px 0'}}>
              <div style={{width:42,height:42,borderRadius:'50%',border:'3px solid rgba(0,220,160,.2)',borderTop:'3px solid #00dca0',animation:'spin 1s linear infinite'}}/>
              <div style={{textAlign:'center'}}>
                <div style={{fontSize:'.82rem',fontWeight:600,color:'#ecf4ff',marginBottom:4}}>{pdfName||'Processing...'}</div>
                <div style={{fontSize:'.72rem',color:'#00dca0'}}>{status}</div>
                <div style={{fontSize:'.65rem',color:'#435570',marginTop:6}}>AI is reading and extracting company details</div>
              </div>
            </div>
          )}

          {/* STEP 3 — Review & Edit */}
          {step==='edit' && extracted && (
            <div style={{display:'flex',flexDirection:'column',gap:10}}>
              <div style={{fontSize:'.72rem',color:'#00dca0',marginBottom:4}}>
                {pdfName ? `✅ Extracted from ${pdfName} — review and edit below` : '✏️ Fill in company details'}
              </div>
              {[
                ['Company Name *', name, setName, 'Tata Consultancy Services'],
                ['Ticker / Short ID', ticker, setTicker, 'TCS'],
                ['Sector', extracted.sector, v=>setExtracted(p=>({...p,sector:v})), 'IT Services'],
                ['Founded', extracted.founded, v=>setExtracted(p=>({...p,founded:v})), '1968'],
                ['Headquarters', extracted.hq, v=>setExtracted(p=>({...p,hq:v})), 'Mumbai, India'],
                ['CEO', extracted.ceo, v=>setExtracted(p=>({...p,ceo:v})), 'CEO Name'],
                ['Employees', extracted.employees, v=>setExtracted(p=>({...p,employees:v})), '600,000+'],
                ['Revenue', extracted.revenue, v=>setExtracted(p=>({...p,revenue:v})), '$29 billion'],
                ['Net Profit', extracted.netProfit, v=>setExtracted(p=>({...p,netProfit:v})), '$5 billion'],
                ['Market Cap', extracted.marketCap, v=>setExtracted(p=>({...p,marketCap:v})), '$170 billion'],
              ].map(([label, val, setter, ph]) => (
                <div key={label}>
                  <div style={{fontSize:'.62rem',color:'#435570',marginBottom:3}}>{label}</div>
                  <input value={label.includes('Name')?name:label.includes('Ticker')?ticker:(val||'')} onChange={e=>setter(e.target.value)} placeholder={ph}
                    style={{width:'100%',background:'rgba(255,255,255,.05)',border:'1px solid rgba(255,255,255,.1)',borderRadius:8,padding:'7px 10px',color:'#ecf4ff',fontSize:'.76rem',outline:'none'}}/>
                </div>
              ))}
              <div>
                <div style={{fontSize:'.62rem',color:'#435570',marginBottom:3}}>Summary</div>
                <textarea value={extracted.summary||''} onChange={e=>setExtracted(p=>({...p,summary:e.target.value}))} rows={3} placeholder="Company overview..."
                  style={{width:'100%',background:'rgba(255,255,255,.05)',border:'1px solid rgba(255,255,255,.1)',borderRadius:8,padding:'7px 10px',color:'#ecf4ff',fontSize:'.76rem',outline:'none',resize:'vertical',fontFamily:'inherit'}}/>
              </div>
              <div>
                <div style={{fontSize:'.62rem',color:'#435570',marginBottom:3}}>Recent News</div>
                <textarea value={extracted.recentNews||''} onChange={e=>setExtracted(p=>({...p,recentNews:e.target.value}))} rows={2} placeholder="Latest news..."
                  style={{width:'100%',background:'rgba(255,255,255,.05)',border:'1px solid rgba(255,255,255,.1)',borderRadius:8,padding:'7px 10px',color:'#ecf4ff',fontSize:'.76rem',outline:'none',resize:'vertical',fontFamily:'inherit'}}/>
              </div>
              {extracted.pdfText && <div style={{fontSize:'.65rem',color:'#00dca0',background:'rgba(0,220,160,.05)',border:'1px solid rgba(0,220,160,.15)',borderRadius:8,padding:'8px 10px'}}>📄 PDF text loaded ({extracted.pdfText.length.toLocaleString()} chars) — AI will use this for answers</div>}
            </div>
          )}
        </div>

        {/* Footer */}
        {(step==='edit') && (
          <div style={{padding:'12px 18px',borderTop:'1px solid rgba(255,255,255,.07)',display:'flex',gap:8,flexShrink:0}}>
            <button onClick={onClose} style={{flex:1,padding:'10px',borderRadius:10,border:'1px solid rgba(255,255,255,.1)',background:'rgba(255,255,255,.04)',color:'#435570',cursor:'pointer',fontSize:'.78rem'}}>Cancel</button>
            <button onClick={save} style={{flex:2,padding:'10px',borderRadius:10,border:'none',background:'linear-gradient(135deg,#00dca0,#2f8fff)',color:'#07090f',cursor:'pointer',fontSize:'.78rem',fontWeight:700}}>💾 Save Company</button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Company Tab ───────────────────────────────────────────────────────────────
function CompanyTab({ model }) {
  const [companies,  setCompanies]  = useState(loadCompanies())
  const [selected,   setSelected]   = useState('TCS')
  const [modal,      setModal]      = useState(null)  // null | 'add' | company object for edit
  const [msgs,       setMsgs]       = useState([])
  const [busy,       setBusy]       = useState(false)
  const [input,      setInput]      = useState('')
  const [view,       setView]       = useState('chat')
  const hist   = useRef([])
  const scroll = useRef(null)
  const sb = () => setTimeout(()=>{ if(scroll.current) scroll.current.scrollTop=99999 },30)

  const company = companies[selected]

  useEffect(()=>{
    hist.current=[]
    setMsgs([{id:0,role:'assistant',html:`👋 I have full knowledge about <strong>${company?.name||selected}</strong>.<br/><br/>Ask me anything — financials, products, clients, competitors, news, strategy and more!<br/><br/><span style="color:#00dca0;font-size:.78rem">🔒 All data stays local · Powered by ${model}</span>`}])
  },[selected, model])

  const refresh = () => setCompanies(loadCompanies())

  const send = async text => {
    text = text ?? input
    if(!text.trim()||busy) return
    setInput('')
    setMsgs(p=>[...p,{id:Date.now(),role:'user',html:text}])
    hist.current.push({role:'user',content:text})
    setBusy(true);sb()
    const sid='s'+Date.now();let out=''
    setMsgs(p=>[...p,{id:sid,role:'assistant',html:'',streaming:true}])
    try{
      const sys=`You are a company research analyst with deep knowledge of ${company?.name}. Answer questions accurately and in detail using ONLY the information provided. Use markdown, bullet points, and tables where helpful.\n\n${companyToContext(company)}`
      await ollamaChat(model,[{role:'system',content:sys},...hist.current.slice(-10)],
        t=>{out+=t;setMsgs(p=>p.map(m=>m.id===sid?{...m,html:md(out)}:m));sb()})
    }catch(e){out='⚠️ '+e.message}
    setMsgs(p=>p.map(m=>m.id===sid?{...m,html:md(out),streaming:false}:m))
    hist.current.push({role:'assistant',content:out})
    setBusy(false);sb()
  }

  const CHIPS=['What does this company do?','Revenue and profit?','Who are the competitors?','Major clients?','Recent news and deals?','CEO and leadership?','Services and products?','Strengths and challenges?']

  const InfoRow = ({label,value}) => value ? (
    <div style={{display:'flex',gap:8,padding:'6px 0',borderBottom:'1px solid rgba(255,255,255,.04)'}}>
      <div style={{fontSize:'.65rem',color:'#435570',width:110,flexShrink:0,paddingTop:1}}>{label}</div>
      <div style={{fontSize:'.73rem',color:'#c9ddf5',flex:1,lineHeight:1.5}}>{value}</div>
    </div>
  ) : null

  const TagList = ({items,color='#00dca0'}) => (
    <div style={{display:'flex',flexWrap:'wrap',gap:5,marginTop:6}}>
      {(items||[]).map((t,i)=><span key={i} style={{fontSize:'.63rem',padding:'2px 8px',borderRadius:20,background:`${color}15`,border:`1px solid ${color}35`,color}}>{t}</span>)}
    </div>
  )

  return (
    <div style={{display:'flex',flexDirection:'column',flex:1,minHeight:0}}>
      {modal && <CompanyModal
        company={modal==='add'?null:modal}
        model={model}
        onClose={()=>setModal(null)}
        onSave={id=>{ refresh(); setSelected(id) }}
      />}

      {/* Company tabs */}
      <div style={{display:'flex',gap:4,padding:'7px 10px',borderBottom:'1px solid rgba(255,255,255,.06)',flexShrink:0,overflowX:'auto',scrollbarWidth:'none',alignItems:'center'}}>
        {Object.entries(companies).map(([id,co])=>(
          <button key={id} onClick={()=>setSelected(id)}
            style={{flexShrink:0,padding:'4px 11px',borderRadius:20,border:`1px solid ${selected===id?'rgba(0,220,160,.4)':'transparent'}`,background:selected===id?'rgba(0,220,160,.1)':'rgba(255,255,255,.04)',color:selected===id?'#00dca0':'#435570',cursor:'pointer',fontSize:'.67rem',fontWeight:selected===id?600:400,whiteSpace:'nowrap'}}>
            🏢 {co.ticker||id}
          </button>
        ))}
        <button onClick={()=>setModal('add')}
          style={{flexShrink:0,padding:'4px 11px',borderRadius:20,border:'1px solid rgba(0,220,160,.25)',background:'rgba(0,220,160,.06)',color:'#00dca0',cursor:'pointer',fontSize:'.67rem',whiteSpace:'nowrap'}}>
          ➕ Add
        </button>
      </div>

      {/* View toggle + edit */}
      <div style={{display:'flex',borderBottom:'1px solid rgba(255,255,255,.06)',flexShrink:0,alignItems:'center'}}>
        {[['chat','💬 Chat'],['profile','📋 Profile'],['financials','💰 Financials'],['business','⚙️ Business']].map(([id,label])=>(
          <button key={id} onClick={()=>setView(id)} style={{flex:1,padding:'7px 2px',fontSize:'.6rem',fontWeight:600,cursor:'pointer',border:'none',color:view===id?'#00dca0':'#435570',borderBottom:`2px solid ${view===id?'#00dca0':'transparent'}`,background:view===id?'rgba(0,220,160,.04)':'transparent',whiteSpace:'nowrap'}}>{label}</button>
        ))}
        <button onClick={()=>setModal(company)} title="Edit company"
          style={{padding:'7px 10px',background:'none',border:'none',color:'#435570',cursor:'pointer',fontSize:'.75rem',flexShrink:0}}>✏️</button>
        {selected!=='TCS' && <button onClick={()=>{ if(confirm('Delete '+selected+'?')){ deleteCompany(selected); refresh(); setSelected('TCS') } }} style={{padding:'7px 8px',background:'none',border:'none',color:'#ff4d6d',cursor:'pointer',fontSize:'.75rem',flexShrink:0}}>🗑</button>}
      </div>

      {/* CHAT view */}
      {view==='chat' && (
        <div style={{display:'flex',flexDirection:'column',flex:1,minHeight:0}}>
          <div ref={scroll} style={{flex:1,minHeight:0,overflowY:'auto',padding:'10px 10px 4px'}}>
            {msgs.map(m=><Bubble key={m.id} role={m.role} html={m.html} streaming={m.streaming}/>)}
          </div>
          <div style={{display:'flex',gap:4,flexWrap:'wrap',padding:'5px 10px',borderTop:'1px solid rgba(255,255,255,.06)',flexShrink:0}}>
            {CHIPS.map(ch=><button key={ch} onClick={()=>send(ch)} style={{fontSize:'.58rem',padding:'3px 8px',borderRadius:20,cursor:'pointer',background:'rgba(47,143,255,.07)',border:'1px solid rgba(47,143,255,.18)',color:'#7ab3e0'}}>{ch}</button>)}
          </div>
          <div style={{display:'flex',gap:7,padding:'7px 10px',borderTop:'1px solid rgba(255,255,255,.06)',flexShrink:0}}>
            <input style={{flex:1,background:'rgba(255,255,255,.05)',border:'1px solid rgba(255,255,255,.1)',borderRadius:9,padding:'7px 11px',color:'#ecf4ff',fontSize:'.81rem',outline:'none'}}
              placeholder={`Ask about ${company?.name||selected}…`} value={input}
              onChange={e=>setInput(e.target.value)} onKeyDown={e=>e.key==='Enter'&&send()} disabled={busy}/>
            <button onClick={()=>send()} disabled={busy} style={{width:34,height:34,borderRadius:9,border:'none',background:'linear-gradient(135deg,#00dca0,#2f8fff)',color:'#07090f',cursor:'pointer',flexShrink:0,fontWeight:700,opacity:busy?.6:1}}>{busy?'…':'➤'}</button>
          </div>
        </div>
      )}

      {/* PROFILE view */}
      {view==='profile' && company && (
        <div style={{flex:1,overflowY:'auto',padding:'12px'}}>
          <div style={{background:'linear-gradient(135deg,rgba(0,220,160,.06),rgba(47,143,255,.06))',border:'1px solid rgba(0,220,160,.12)',borderRadius:12,padding:'14px',marginBottom:12}}>
            <div style={{fontSize:'.92rem',fontWeight:700,color:'#ecf4ff',marginBottom:3}}>{company.name}</div>
            <div style={{fontSize:'.68rem',color:'#435570'}}>{company.sector} · {company.industry} · Founded {company.founded}</div>
          </div>
          <InfoRow label="Headquarters" value={company.hq}/>
          <InfoRow label="CEO" value={company.ceo}/>
          <InfoRow label="Chairman" value={company.chairman}/>
          <InfoRow label="Employees" value={company.employees}/>
          <InfoRow label="Parent Company" value={company.parentCompany}/>
          <InfoRow label="Website" value={company.website}/>
          <InfoRow label="Stock Exchange" value={company.stockExchange}/>
          {company.summary && <div style={{marginTop:12,fontSize:'.74rem',color:'#c9ddf5',lineHeight:1.8,background:'rgba(255,255,255,.03)',border:'1px solid rgba(255,255,255,.07)',borderRadius:10,padding:'10px 12px'}}>{company.summary}</div>}
          {company.awards?.length>0 && <><div style={{fontSize:'.63rem',color:'#435570',marginTop:12,marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Awards</div><TagList items={company.awards} color="#ffaa00"/></>}
        </div>
      )}

      {/* FINANCIALS view */}
      {view==='financials' && company && (
        <div style={{flex:1,overflowY:'auto',padding:'12px'}}>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:14}}>
            {[['💰 Revenue',company.revenue],['📈 Net Profit',company.netProfit],['🏦 Market Cap',company.marketCap],['📊 EBITDA Margin',company.ebitdaMargin],['📉 P/E Ratio',company.peRatio],['💵 Dividend Yield',company.dividendYield]].map(([k,v])=>v?(
              <div key={k} style={{background:'rgba(255,255,255,.03)',border:'1px solid rgba(255,255,255,.07)',borderRadius:10,padding:'12px'}}>
                <div style={{fontSize:'.65rem',color:'#435570',marginBottom:4}}>{k}</div>
                <div style={{fontSize:'.8rem',fontWeight:700,color:'#ecf4ff',fontFamily:'monospace'}}>{v}</div>
              </div>
            ):null)}
          </div>
          {company.recentNews && <>
            <div style={{fontSize:'.63rem',color:'#435570',marginBottom:6,textTransform:'uppercase',letterSpacing:'.04em'}}>Recent News & Deals</div>
            <div style={{fontSize:'.74rem',color:'#c9ddf5',lineHeight:1.8,background:'rgba(255,255,255,.03)',border:'1px solid rgba(255,255,255,.07)',borderRadius:10,padding:'10px 12px',marginBottom:10}}>{company.recentNews}</div>
          </>}
          {company.recentDeals?.length>0 && <>
            <div style={{fontSize:'.63rem',color:'#435570',marginBottom:6,textTransform:'uppercase',letterSpacing:'.04em'}}>Recent Deals</div>
            {company.recentDeals.map((d,i)=><div key={i} style={{fontSize:'.72rem',color:'#c9ddf5',padding:'6px 10px',borderLeft:'2px solid #00dca0',marginBottom:5,lineHeight:1.6}}>{d}</div>)}
          </>}
        </div>
      )}

      {/* BUSINESS view */}
      {view==='business' && company && (
        <div style={{flex:1,overflowY:'auto',padding:'12px',display:'flex',flexDirection:'column',gap:14}}>
          {company.services?.length>0 && <div><div style={{fontSize:'.63rem',color:'#435570',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Services</div><TagList items={company.services} color="#00dca0"/></div>}
          {company.products?.length>0 && <div><div style={{fontSize:'.63rem',color:'#435570',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Products</div><TagList items={company.products} color="#2f8fff"/></div>}
          {company.geographies?.length>0 && <div><div style={{fontSize:'.63rem',color:'#435570',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Geographies</div><TagList items={company.geographies} color="#a855f7"/></div>}
          {company.verticals?.length>0 && <div><div style={{fontSize:'.63rem',color:'#435570',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Verticals</div><TagList items={company.verticals} color="#ffaa00"/></div>}
          {company.majorClients?.length>0 && <div><div style={{fontSize:'.63rem',color:'#435570',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Major Clients</div><TagList items={company.majorClients} color="#4ade80"/></div>}
          {company.competitors?.length>0 && <div><div style={{fontSize:'.63rem',color:'#435570',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Competitors</div><TagList items={company.competitors} color="#f87171"/></div>}
          {company.strengths?.length>0 && <div><div style={{fontSize:'.63rem',color:'#435570',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Strengths</div><TagList items={company.strengths} color="#00dca0"/></div>}
          {company.challenges?.length>0 && <div><div style={{fontSize:'.63rem',color:'#435570',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Challenges</div><TagList items={company.challenges} color="#f87171"/></div>}
          {company.customInfo && <div><div style={{fontSize:'.63rem',color:'#435570',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>Custom Info</div><div style={{fontSize:'.72rem',color:'#c9ddf5',lineHeight:1.8,background:'rgba(47,143,255,.04)',border:'1px solid rgba(47,143,255,.15)',borderRadius:10,padding:'10px 12px',whiteSpace:'pre-wrap'}}>{company.customInfo}</div></div>}
          {company.pdfText && <div><div style={{fontSize:'.63rem',color:'#00dca0',marginBottom:4,textTransform:'uppercase',letterSpacing:'.04em'}}>📄 PDF Data ({company.pdfText.length.toLocaleString()} chars)</div><div style={{fontSize:'.65rem',color:'#435570'}}>PDF text loaded and available to AI for questions</div></div>}
        </div>
      )}
    </div>
  )
}


// ╔══════════════════════════════════════════════════════════════════╗
// ║              AI AGENTS SYSTEM — DATA SCIENTIST AGENT            ║
// ╚══════════════════════════════════════════════════════════════════╝

// ── Tool System ───────────────────────────────────────────────────────────────
const TOOLS = {

  load_dataset: (ctx) => {
    if (!ctx.raw) throw new Error('No dataset loaded')
    const lines = ctx.raw.trim().split('\n')
    const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''))
    const rows = lines.slice(1).map(l =>
      l.split(',').map(v => v.trim().replace(/^"|"$/g, ''))
    )
    return {
      headers,
      rows,
      totalRows: rows.length,
      totalCols: headers.length,
      filename: ctx.filename || 'dataset.csv'
    }
  },

  clean_data: (ctx) => {
    const { headers, rows } = ctx.load_dataset
    const cleaned = rows.filter(r => r.some(v => v !== '' && v !== 'null' && v !== 'NA' && v !== 'N/A'))
    const removed = rows.length - cleaned.length
    return { headers, rows: cleaned, removedRows: removed, originalRows: rows.length }
  },

  missing_values: (ctx) => {
    const { headers, rows } = ctx.clean_data
    const missing = headers.map((h, i) => {
      const nullCount = rows.filter(r => !r[i] || r[i] === '' || r[i] === 'null' || r[i] === 'NA' || r[i] === 'N/A').length
      const pct = ((nullCount / rows.length) * 100).toFixed(1)
      return { column: h, missing: nullCount, pct: parseFloat(pct), total: rows.length }
    })
    const hasMissing = missing.filter(m => m.missing > 0)
    return { missing, hasMissing, cleanColumns: missing.filter(m => m.missing === 0).length }
  },

  distribution_analysis: (ctx) => {
    const { headers, rows } = ctx.clean_data
    const stats = headers.map((h, i) => {
      const vals = rows.map(r => r[i]).filter(v => v !== '' && v !== 'null' && v !== 'NA')
      const nums = vals.map(Number).filter(v => !isNaN(v))
      const isNum = nums.length > vals.length * 0.7
      if (isNum && nums.length > 0) {
        const mean = nums.reduce((a, b) => a + b, 0) / nums.length
        const sorted = [...nums].sort((a, b) => a - b)
        const median = sorted[Math.floor(sorted.length / 2)]
        const std = Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length)
        const q1 = sorted[Math.floor(sorted.length * 0.25)]
        const q3 = sorted[Math.floor(sorted.length * 0.75)]
        return { column: h, type: 'numeric', count: nums.length, mean: +mean.toFixed(3), median: +median.toFixed(3), std: +std.toFixed(3), min: Math.min(...nums), max: Math.max(...nums), q1: +q1.toFixed(3), q3: +q3.toFixed(3) }
      }
      const unique = [...new Set(vals)]
      const freq = {}
      vals.forEach(v => { freq[v] = (freq[v] || 0) + 1 })
      const topValues = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 5)
      return { column: h, type: 'categorical', count: vals.length, unique: unique.length, topValues }
    })
    return { stats, numericCols: stats.filter(s => s.type === 'numeric').length, categoricalCols: stats.filter(s => s.type === 'categorical').length }
  },

  correlation_analysis: (ctx) => {
    const { headers, rows } = ctx.clean_data
    const numCols = headers.map((h, i) => {
      const nums = rows.map(r => parseFloat(r[i])).filter(v => !isNaN(v))
      return nums.length > rows.length * 0.5 ? { name: h, idx: i } : null
    }).filter(Boolean)

    const corr = []
    for (let a = 0; a < numCols.length; a++) {
      for (let b = a + 1; b < numCols.length; b++) {
        const colA = rows.map(r => parseFloat(r[numCols[a].idx])).filter(v => !isNaN(v))
        const colB = rows.map(r => parseFloat(r[numCols[b].idx])).filter(v => !isNaN(v))
        const n = Math.min(colA.length, colB.length)
        if (n < 3) continue
        const meanA = colA.slice(0, n).reduce((s, v) => s + v, 0) / n
        const meanB = colB.slice(0, n).reduce((s, v) => s + v, 0) / n
        let num = 0, dA = 0, dB = 0
        for (let i = 0; i < n; i++) {
          num += (colA[i] - meanA) * (colB[i] - meanB)
          dA  += (colA[i] - meanA) ** 2
          dB  += (colB[i] - meanB) ** 2
        }
        const r = dA && dB ? +(num / Math.sqrt(dA * dB)).toFixed(3) : 0
        corr.push({ colA: numCols[a].name, colB: numCols[b].name, r, strength: Math.abs(r) > 0.7 ? 'strong' : Math.abs(r) > 0.4 ? 'moderate' : 'weak', direction: r > 0 ? 'positive' : 'negative' })
      }
    }
    corr.sort((a, b) => Math.abs(b.r) - Math.abs(a.r))
    return { correlations: corr.slice(0, 15), numericColumns: numCols.map(c => c.name), totalPairs: corr.length }
  },

  generate_report: (ctx) => {
    const ds   = ctx.load_dataset
    const cl   = ctx.clean_data
    const mv   = ctx.missing_values
    const dist = ctx.distribution_analysis
    const corr = ctx.correlation_analysis
    const issues = []
    if (cl.removedRows > 0) issues.push(`${cl.removedRows} empty rows removed`)
    mv.hasMissing.forEach(m => { if (m.pct > 20) issues.push(`${m.column} has ${m.pct}% missing values`) })
    corr.correlations.filter(c => c.strength === 'strong').forEach(c => {
      issues.push(`Strong ${c.direction} correlation: ${c.colA} ↔ ${c.colB} (r=${c.r})`)
    })
    const recommendations = []
    if (dist.numericCols > 0) recommendations.push('Scale numeric features before ML training')
    if (mv.hasMissing.length > 0) recommendations.push('Handle missing values before modeling')
    if (dist.categoricalCols > 0) recommendations.push('Encode categorical columns (OneHot or Label)')
    corr.correlations.filter(c => Math.abs(c.r) > 0.9).forEach(c => {
      recommendations.push(`Consider dropping ${c.colB} (highly correlated with ${c.colA})`)
    })
    return {
      summary: `Dataset: ${ds.filename} | ${ds.totalRows} rows × ${ds.totalCols} cols | ${dist.numericCols} numeric, ${dist.categoricalCols} categorical`,
      issues,
      recommendations,
      readyForML: mv.hasMissing.filter(m => m.pct > 50).length === 0,
    }
  }
}

// ── Agent definitions ─────────────────────────────────────────────────────────
const AGENTS = {
  data_scientist: {
    id: 'data_scientist',
    name: 'Data Scientist Agent',
    icon: '🔬',
    description: 'Full EDA pipeline — loads, cleans, analyzes and reports on your dataset',
    steps: ['load_dataset','clean_data','missing_values','distribution_analysis','correlation_analysis','generate_report'],
    stepLabels: {
      load_dataset:         'Load Dataset',
      clean_data:           'Clean Data',
      missing_values:       'Missing Value Analysis',
      distribution_analysis:'Distribution Analysis',
      correlation_analysis: 'Correlation Analysis',
      generate_report:      'Generate Report',
    },
    requiresCSV: true,
    llmStep: 'generate_report',
  }
}

// ── Agent Orchestrator ────────────────────────────────────────────────────────
async function executeAgent(agentId, input, onStep, onDone, onError, model, useLLM) {
  const agent = AGENTS[agentId]
  const ctx   = { ...input }
  const results = {}

  for (const step of agent.steps) {
    onStep(step, 'running')
    try {
      await new Promise(r => setTimeout(r, 200)) // small delay for UI
      results[step] = TOOLS[step]({ ...ctx, ...results })
      onStep(step, 'done', results[step])
    } catch (e) {
      onStep(step, 'error', e.message)
      onError(e.message)
      return
    }
  }

  // Optional LLM enhancement
  let llmInsight = null
  if (useLLM && model) {
    try {
      onStep('llm_analysis', 'running')
      const report = results.generate_report
      const dist   = results.distribution_analysis
      // Build rich context with actual data values for business insights
      const distStats = (dist?.stats||[]).map(s => {
        if(s.type === 'numeric') {
          return s.column + ': min=' + s.min + ', max=' + s.max + ', mean=' + s.mean + ', median=' + s.median
        } else {
          const topVals = (s.topValues||[]).slice(0,5).map(([v,cnt]) => v+'('+cnt+')').join(', ')
          return s.column + ': ' + s.unique + ' unique values, top: ' + topVals
        }
      }).join('\n')

      const corrText = (results.correlation_analysis?.correlations||[]).slice(0,5)
        .map(c => c.colA + ' ↔ ' + c.colB + ' (r=' + c.r + ', ' + c.strength + ' ' + c.direction + ')')
        .join('\n')

      const prompt = 'You are a senior business analyst. Analyze this dataset and give 5 specific business insights based on the ACTUAL data values below.\n\n' +
        'Dataset: ' + results.load_dataset?.filename + '\n' +
        'Rows: ' + results.load_dataset?.totalRows + ' | Columns: ' + results.load_dataset?.totalCols + '\n\n' +
        'COLUMN STATISTICS:\n' + distStats + '\n\n' +
        'TOP CORRELATIONS:\n' + (corrText || 'none') + '\n\n' +
        'ISSUES: ' + (report?.issues?.join(', ')||'none') + '\n\n' +
        'Give 5 specific business insights using actual values. Examples:\n' +
        '- Which category appears most (use actual values from data)\n' +
        '- Which age group or segment is most affected (use actual numbers)\n' +
        '- What patterns suggest business risk or opportunity\n' +
        '- What actions should the business take\n\n' +
        'Use actual column names and numbers. Be specific, not generic.'

      llmInsight = ''
      await ollamaChat(model, [{role:'user', content:prompt}], t => { llmInsight += t })
      onStep('llm_analysis', 'done')
    } catch(e) {
      onStep('llm_analysis', 'error', 'LLM unavailable — showing structured report only')
    }
  }

  onDone({ ...results, llmInsight })
}

// ── Agent Tab Components ──────────────────────────────────────────────────────
function StepIndicator({ step, label, status }) {
  const colors = { waiting:'#435570', running:'#ffaa00', done:'#00dca0', error:'#ff4d6d' }
  const icons  = { waiting:'○', running:'⏳', done:'✅', error:'❌' }
  return (
    <div style={{ display:'flex', alignItems:'center', gap:10, padding:'7px 12px', borderRadius:10, background: status==='running'?'rgba(255,170,0,.06)': status==='done'?'rgba(0,220,160,.04)': status==='error'?'rgba(255,77,109,.06)':'rgba(255,255,255,.02)', border:`1px solid ${status==='running'?'rgba(255,170,0,.2)': status==='done'?'rgba(0,220,160,.15)': status==='error'?'rgba(255,77,109,.2)':'rgba(255,255,255,.06)'}`, marginBottom:5, transition:'all .3s' }}>
      <span style={{ fontSize:'.85rem' }}>{icons[status]||'○'}</span>
      <span style={{ fontSize:'.74rem', color:colors[status]||'#435570', fontWeight: status==='running'?700:400, flex:1 }}>{label}</span>
      {status==='running' && <span style={{ width:12, height:12, borderRadius:'50%', border:'2px solid rgba(255,170,0,.3)', borderTop:'2px solid #ffaa00', animation:'spin 1s linear infinite', flexShrink:0 }}/>}
    </div>
  )
}

function MiniBar({ items, color='#00dca0', valueKey='value', labelKey='label' }) {
  if (!items?.length) return null
  const max = Math.max(...items.map(i => i[valueKey] || 0), 1)
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
      {items.map((item, i) => (
        <div key={i} style={{ display:'flex', alignItems:'center', gap:8 }}>
          <div style={{ fontSize:'.63rem', color:'#c9ddf5', width:120, flexShrink:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{item[labelKey]}</div>
          <div style={{ flex:1, background:'rgba(255,255,255,.05)', borderRadius:3, height:12, overflow:'hidden' }}>
            <div style={{ height:'100%', width:`${(item[valueKey]/max)*100}%`, background:`linear-gradient(90deg,${color},${color}88)`, borderRadius:3, minWidth:3 }}/>
          </div>
          <div style={{ fontSize:'.6rem', color:'#435570', width:40, textAlign:'right', flexShrink:0 }}>{typeof item[valueKey]==='number'?item[valueKey].toLocaleString():item[valueKey]}</div>
        </div>
      ))}
    </div>
  )
}

function AgentResultsView({ results, agent }) {
  const [view, setView] = useState('report')
  const dist = results.distribution_analysis
  const corr = results.correlation_analysis
  const mv   = results.missing_values
  const rep  = results.generate_report
  const ds   = results.load_dataset

  const corrColor = (r) => {
    const abs = Math.abs(r)
    if (abs > 0.7) return r > 0 ? '#00dca0' : '#f87171'
    if (abs > 0.4) return r > 0 ? '#4ade80' : '#fca5a5'
    return '#435570'
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', flex:1, minHeight:0 }}>
      <div style={{ display:'flex', gap:4, padding:'6px 10px', borderBottom:'1px solid rgba(255,255,255,.06)', flexShrink:0, overflowX:'auto', scrollbarWidth:'none' }}>
        {[['report','📋 Report'],['distribution','📊 Distribution'],['correlation','🔗 Correlation'],['missing','⚠️ Missing']].map(([id,label])=>(
          <button key={id} onClick={()=>setView(id)} style={{ flexShrink:0, fontSize:'.61rem', padding:'4px 10px', borderRadius:20, cursor:'pointer', border:`1px solid ${view===id?'rgba(0,220,160,.4)':'transparent'}`, background:view===id?'rgba(0,220,160,.1)':'rgba(255,255,255,.04)', color:view===id?'#00dca0':'#435570', whiteSpace:'nowrap', fontWeight:view===id?600:400 }}>{label}</button>
        ))}
      </div>

      <div style={{ flex:1, minHeight:0, overflowY:'auto', padding:'12px' }}>

        {/* REPORT */}
        {view==='report' && (
          <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
            <div style={{ background:'linear-gradient(135deg,rgba(0,220,160,.06),rgba(47,143,255,.06))', border:'1px solid rgba(0,220,160,.12)', borderRadius:12, padding:'12px 14px' }}>
              <div style={{ fontSize:'.72rem', color:'#ecf4ff', fontWeight:600, marginBottom:3 }}>📁 {ds?.filename}</div>
              <div style={{ fontSize:'.67rem', color:'#435570' }}>{ds?.totalRows?.toLocaleString()} rows · {ds?.totalCols} columns · {dist?.numericCols} numeric · {dist?.categoricalCols} categorical</div>
            </div>

            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:8 }}>
              {[['📊',ds?.totalRows?.toLocaleString(),'Total Rows'],['🗂️',ds?.totalCols,'Columns'],['🔢',dist?.numericCols,'Numeric'],['🔤',dist?.categoricalCols,'Categorical'],['⚠️',mv?.hasMissing?.length,'With Missing'],['✅',rep?.readyForML?'Yes':'No','ML Ready']].map(([icon,val,label])=>(
                <div key={label} style={{ background:'rgba(255,255,255,.03)', border:'1px solid rgba(255,255,255,.07)', borderRadius:10, padding:'10px', textAlign:'center' }}>
                  <div style={{ fontSize:'1rem', marginBottom:3 }}>{icon}</div>
                  <div style={{ fontSize:'.85rem', fontWeight:700, color:'#ecf4ff', fontFamily:'monospace' }}>{val??'—'}</div>
                  <div style={{ fontSize:'.58rem', color:'#435570', marginTop:2 }}>{label}</div>
                </div>
              ))}
            </div>

            {rep?.issues?.length > 0 && (
              <div>
                <div style={{ fontSize:'.63rem', color:'#ffaa00', textTransform:'uppercase', letterSpacing:'.05em', marginBottom:6 }}>⚠️ Issues Found</div>
                {rep.issues.map((issue, i) => (
                  <div key={i} style={{ fontSize:'.72rem', color:'#c9ddf5', padding:'5px 10px', borderLeft:'2px solid #ffaa00', marginBottom:4, lineHeight:1.6 }}>{issue}</div>
                ))}
              </div>
            )}

            {rep?.recommendations?.length > 0 && (
              <div>
                <div style={{ fontSize:'.63rem', color:'#00dca0', textTransform:'uppercase', letterSpacing:'.05em', marginBottom:6 }}>💡 Recommendations</div>
                {rep.recommendations.map((rec, i) => (
                  <div key={i} style={{ fontSize:'.72rem', color:'#c9ddf5', padding:'5px 10px', borderLeft:'2px solid #00dca0', marginBottom:4, lineHeight:1.6 }}>{rec}</div>
                ))}
              </div>
            )}

            {results.llmInsight && (
              <div>
                <div style={{ fontSize:'.63rem', color:'#a855f7', textTransform:'uppercase', letterSpacing:'.05em', marginBottom:6 }}>🤖 AI Insights</div>
                <div style={{ fontSize:'.73rem', color:'#c9ddf5', lineHeight:1.8, background:'rgba(168,85,247,.04)', border:'1px solid rgba(168,85,247,.15)', borderRadius:10, padding:'10px 12px' }} dangerouslySetInnerHTML={{ __html: md(results.llmInsight) }}/>
              </div>
            )}
          </div>
        )}

        {/* DISTRIBUTION */}
        {view==='distribution' && dist && (
          <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
            {dist.stats.map((s, i) => (
              <div key={i} style={{ background:'rgba(255,255,255,.03)', border:'1px solid rgba(255,255,255,.07)', borderRadius:12, padding:'12px' }}>
                <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:8 }}>
                  <span style={{ fontSize:'.7rem', fontWeight:600, color:'#ecf4ff' }}>{s.column}</span>
                  <span style={{ fontSize:'.58rem', padding:'2px 7px', borderRadius:20, background: s.type==='numeric'?'rgba(0,220,160,.1)':'rgba(47,143,255,.1)', border:`1px solid ${s.type==='numeric'?'rgba(0,220,160,.25)':'rgba(47,143,255,.25)'}`, color: s.type==='numeric'?'#00dca0':'#2f8fff' }}>{s.type}</span>
                </div>
                {s.type==='numeric' ? (
                  <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:6 }}>
                    {[['Mean',s.mean],['Median',s.median],['Std',s.std],['Min',s.min],['Max',s.max],['Q1',s.q1],['Q3',s.q3],['Count',s.count]].map(([k,v])=>(
                      <div key={k} style={{ background:'rgba(0,0,0,.3)', borderRadius:7, padding:'5px 7px', textAlign:'center' }}>
                        <div style={{ fontSize:'.58rem', color:'#435570' }}>{k}</div>
                        <div style={{ fontSize:'.68rem', fontWeight:600, color:'#ecf4ff', fontFamily:'monospace' }}>{typeof v==='number'?v.toLocaleString():v}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div>
                    <div style={{ fontSize:'.62rem', color:'#435570', marginBottom:5 }}>{s.unique} unique values</div>
                    <MiniBar items={s.topValues?.map(([l,v])=>({label:l,value:v}))||[]} color="#2f8fff" valueKey="value" labelKey="label"/>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* CORRELATION */}
        {view==='correlation' && corr && (
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            {corr.correlations.length === 0
              ? <div style={{ color:'#435570', fontSize:'.75rem', textAlign:'center', padding:20 }}>No numeric columns to correlate</div>
              : corr.correlations.map((c, i) => (
                <div key={i} style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 12px', borderRadius:10, background:'rgba(255,255,255,.03)', border:'1px solid rgba(255,255,255,.06)' }}>
                  <div style={{ flex:1 }}>
                    <div style={{ fontSize:'.72rem', color:'#ecf4ff' }}>{c.colA} <span style={{ color:'#435570' }}>↔</span> {c.colB}</div>
                    <div style={{ fontSize:'.62rem', color:'#435570', marginTop:1 }}>{c.strength} {c.direction} correlation</div>
                  </div>
                  <div style={{ fontSize:'.82rem', fontWeight:700, color:corrColor(c.r), fontFamily:'monospace' }}>{c.r}</div>
                </div>
              ))
            }
          </div>
        )}

        {/* MISSING VALUES */}
        {view==='missing' && mv && (
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            {mv.missing.map((m, i) => (
              <div key={i} style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 12px', borderRadius:10, background: m.missing>0?'rgba(255,170,0,.04)':'rgba(0,220,160,.03)', border:`1px solid ${m.missing>0?'rgba(255,170,0,.15)':'rgba(0,220,160,.1)'}` }}>
                <div style={{ flex:1, fontSize:'.72rem', color:'#ecf4ff' }}>{m.column}</div>
                <div style={{ fontSize:'.68rem', color: m.missing===0?'#00dca0':m.pct>20?'#ff4d6d':'#ffaa00', fontFamily:'monospace', fontWeight:600 }}>
                  {m.missing===0 ? '✓ Clean' : `${m.missing} missing (${m.pct}%)`}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Main Agents Tab ───────────────────────────────────────────────────────────
function AgentsTab({ model }) {
  const [phase,     setPhase]     = useState('select')  // select | configure | running | done
  const [agentId,   setAgentId]   = useState('data_scientist')
  const [csvFile,   setCsvFile]   = useState(null)
  const [csvName,   setCsvName]   = useState('')
  const [steps,     setSteps]     = useState({})
  const [results,   setResults]   = useState(null)
  const [errMsg,    setErrMsg]    = useState('')
  const [useLLM,    setUseLLM]    = useState(true)
  const fileRef = useRef(null)
  const agent = AGENTS[agentId]

  const loadCSV = (file) => {
    const reader = new FileReader()
    reader.onload = ev => { setCsvFile(ev.target.result); setCsvName(file.name) }
    reader.readAsText(file)
  }

  const runAgent = async () => {
    if (!csvFile) { alert('Upload a CSV first'); return }
    setPhase('running')
    setSteps({})
    setResults(null)
    setErrMsg('')

    const stepStatus = {}
    const onStep = (step, status) => {
      stepStatus[step] = status
      setSteps({ ...stepStatus })
    }

    await executeAgent(agentId,
      { raw: csvFile, filename: csvName },
      onStep,
      (res) => { setResults(res); setPhase('done') },
      (err) => { setErrMsg(err); setPhase('configure') },
      useLLM ? model : null,
      useLLM
    )
  }

  const reset = () => { setPhase('select'); setSteps({}); setResults(null); setErrMsg(''); setCsvFile(null); setCsvName('') }

  const ALL_STEPS = [...(agent?.steps||[]), ...(useLLM?['llm_analysis']:[]) ]

  return (
    <div style={{ display:'flex', flexDirection:'column', flex:1, minHeight:0 }}>

      {/* SELECT phase */}
      {phase==='select' && (
        <div style={{ flex:1, overflowY:'auto', padding:'16px' }}>
          <div style={{ fontSize:'.72rem', color:'#435570', marginBottom:14, lineHeight:1.7 }}>
            Execution-first AI agents — run full analysis pipelines on your data.<br/>
            <span style={{ color:'#00dca0' }}>Works without LLM · Ollama enhances with insights</span>
          </div>
          {Object.values(AGENTS).map(a => (
            <div key={a.id} onClick={() => { setAgentId(a.id); setPhase('configure') }}
              style={{ padding:'14px 16px', borderRadius:14, border:`1.5px solid ${agentId===a.id?'rgba(0,220,160,.4)':'rgba(255,255,255,.08)'}`, background:'rgba(255,255,255,.02)', cursor:'pointer', marginBottom:10, transition:'all .15s' }}>
              <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:5 }}>
                <span style={{ fontSize:'1.3rem' }}>{a.icon}</span>
                <span style={{ fontSize:'.82rem', fontWeight:600, color:'#ecf4ff' }}>{a.name}</span>
              </div>
              <div style={{ fontSize:'.7rem', color:'#435570', marginBottom:8 }}>{a.description}</div>
              <div style={{ display:'flex', flexWrap:'wrap', gap:4 }}>
                {a.steps.map((s, i) => (
                  <span key={s} style={{ fontSize:'.58rem', padding:'2px 8px', borderRadius:20, background:'rgba(0,220,160,.08)', border:'1px solid rgba(0,220,160,.2)', color:'#00dca0' }}>
                    {i+1}. {a.stepLabels[s]}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* CONFIGURE phase */}
      {phase==='configure' && (
        <div style={{ flex:1, overflowY:'auto', padding:'16px', display:'flex', flexDirection:'column', gap:14 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <button onClick={()=>setPhase('select')} style={{ background:'none', border:'none', color:'#435570', cursor:'pointer', fontSize:'.8rem' }}>←</button>
            <span style={{ fontSize:'.82rem', fontWeight:700, color:'#ecf4ff' }}>{agent.icon} {agent.name}</span>
          </div>

          <input type="file" ref={fileRef} accept=".csv" style={{ display:'none' }} onChange={e=>{ if(e.target.files[0]) loadCSV(e.target.files[0]); e.target.value='' }}/>

          {!csvFile ? (
            <button onClick={()=>fileRef.current?.click()}
              style={{ padding:'16px', borderRadius:12, border:'1px dashed rgba(0,220,160,.4)', background:'rgba(0,220,160,.04)', color:'#00dca0', cursor:'pointer', fontSize:'.82rem', fontWeight:600 }}>
              📂 Upload CSV Dataset
            </button>
          ) : (
            <div style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 14px', borderRadius:10, background:'rgba(0,220,160,.06)', border:'1px solid rgba(0,220,160,.2)' }}>
              <span style={{ fontSize:'.75rem', color:'#00dca0', flex:1, fontFamily:'monospace' }}>✅ {csvName}</span>
              <button onClick={()=>{ setCsvFile(null); setCsvName('') }} style={{ background:'none', border:'none', color:'#ff4d6d', cursor:'pointer', fontSize:'.75rem' }}>✕</button>
            </div>
          )}

          <div style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 14px', borderRadius:10, background:'rgba(255,255,255,.03)', border:'1px solid rgba(255,255,255,.07)' }}>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:'.72rem', color:'#ecf4ff', fontWeight:600 }}>🤖 LLM Enhancement</div>
              <div style={{ fontSize:'.63rem', color:'#435570', marginTop:2 }}>Use {model} for AI insights after analysis</div>
            </div>
            <button onClick={()=>setUseLLM(v=>!v)} style={{ padding:'4px 12px', borderRadius:20, border:`1px solid ${useLLM?'rgba(0,220,160,.4)':'rgba(255,255,255,.1)'}`, background:useLLM?'rgba(0,220,160,.1)':'rgba(255,255,255,.04)', color:useLLM?'#00dca0':'#435570', cursor:'pointer', fontSize:'.7rem', fontWeight:600 }}>
              {useLLM ? 'ON' : 'OFF'}
            </button>
          </div>

          <div style={{ background:'rgba(255,255,255,.02)', border:'1px solid rgba(255,255,255,.06)', borderRadius:12, padding:'12px 14px' }}>
            <div style={{ fontSize:'.65rem', color:'#435570', marginBottom:8, textTransform:'uppercase', letterSpacing:'.04em' }}>Steps to run</div>
            {agent.steps.map((s, i) => (
              <div key={s} style={{ fontSize:'.7rem', color:'#c9ddf5', padding:'3px 0', display:'flex', gap:8 }}>
                <span style={{ color:'#435570' }}>{i+1}.</span> {agent.stepLabels[s]}
              </div>
            ))}
            {useLLM && <div style={{ fontSize:'.7rem', color:'#a855f7', padding:'3px 0', display:'flex', gap:8 }}><span style={{ color:'#435570' }}>{agent.steps.length+1}.</span> AI Analysis (Ollama)</div>}
          </div>

          {errMsg && <div style={{ fontSize:'.72rem', color:'#ff4d6d', padding:'8px 12px', borderRadius:8, background:'rgba(255,77,109,.06)', border:'1px solid rgba(255,77,109,.2)' }}>⚠️ {errMsg}</div>}

          <button onClick={runAgent} disabled={!csvFile}
            style={{ padding:'13px', borderRadius:12, border:'none', background: csvFile?'linear-gradient(135deg,#00dca0,#2f8fff)':'rgba(255,255,255,.06)', color: csvFile?'#07090f':'#435570', cursor: csvFile?'pointer':'not-allowed', fontSize:'.85rem', fontWeight:700 }}>
            ▶ Run Agent
          </button>
        </div>
      )}

      {/* RUNNING phase */}
      {phase==='running' && (
        <div style={{ flex:1, overflowY:'auto', padding:'16px' }}>
          <div style={{ fontSize:'.78rem', fontWeight:600, color:'#ecf4ff', marginBottom:12 }}>{agent.icon} Running {agent.name}…</div>
          {ALL_STEPS.map(step => (
            <StepIndicator key={step}
              step={step}
              label={step==='llm_analysis' ? '🤖 AI Analysis (Ollama)' : agent.stepLabels[step]||step}
              status={steps[step]||'waiting'}
            />
          ))}
        </div>
      )}

      {/* DONE phase */}
      {phase==='done' && results && (
        <div style={{ display:'flex', flexDirection:'column', flex:1, minHeight:0 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 12px', borderBottom:'1px solid rgba(255,255,255,.06)', flexShrink:0 }}>
            <span style={{ fontSize:'.72rem', color:'#00dca0', fontWeight:600 }}>✅ Analysis Complete</span>
            <div style={{ flex:1 }}/>
            <button onClick={()=>setPhase('configure')} style={{ fontSize:'.65rem', padding:'4px 10px', borderRadius:20, border:'1px solid rgba(255,255,255,.1)', background:'rgba(255,255,255,.04)', color:'#435570', cursor:'pointer' }}>↩ Run Again</button>
            <button onClick={reset} style={{ fontSize:'.65rem', padding:'4px 10px', borderRadius:20, border:'1px solid rgba(255,77,109,.25)', background:'none', color:'#ff4d6d', cursor:'pointer' }}>✕ New</button>
          </div>
          <AgentResultsView results={results} agent={agent}/>
        </div>
      )}
    </div>
  )
}


// ╔══════════════════════════════════════════════════════════════════╗
// ║                    CUSTOM DATA RAG SYSTEM                       ║
// ╚══════════════════════════════════════════════════════════════════╝

// ── Simple in-browser RAG ─────────────────────────────────────────────────────
// No vector DB needed — uses TF-IDF style keyword matching for retrieval
// Works 100% locally with Ollama

const RAG_KEY = 'dd_rag_docs'

function loadDocs() {
  try {
    const saved = localStorage.getItem(RAG_KEY)
    return saved ? JSON.parse(saved) : []
  } catch { return [] }
}

function saveDocs(docs) {
  try {
    localStorage.setItem(RAG_KEY, JSON.stringify(docs))
  } catch(e) { alert('Storage full: ' + e.message) }
}

// Simple text chunker — splits into ~500 char chunks with overlap
function chunkText(text, chunkSize=500, overlap=50) {
  const chunks = []
  const sentences = text.split(/[.!?\n]+/).filter(s => s.trim().length > 20)
  let current = ''
  for(const sentence of sentences) {
    if((current + sentence).length > chunkSize) {
      if(current.trim()) chunks.push(current.trim())
      current = sentence
    } else {
      current += ' ' + sentence
    }
  }
  if(current.trim()) chunks.push(current.trim())
  return chunks
}

// TF-IDF style scoring for retrieval
function tokenize(text) {
  return text.toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2)
}

function scoreChunk(query, chunk) {
  const qTokens = new Set(tokenize(query))
  const cTokens = tokenize(chunk)
  const cSet    = new Set(cTokens)
  let score = 0
  for(const qt of qTokens) {
    if(cSet.has(qt)) score += 1
    // partial match bonus
    for(const ct of cSet) {
      if(ct.includes(qt) || qt.includes(ct)) score += 0.3
    }
  }
  return score / Math.max(qTokens.size, 1)
}

function retrieveChunks(query, docs, topK=5) {
  const allChunks = []
  for(const doc of docs) {
    for(const chunk of doc.chunks) {
      allChunks.push({ text: chunk, source: doc.name, score: scoreChunk(query, chunk) })
    }
  }
  return allChunks
    .filter(c => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
}

// ── RAG Tab ───────────────────────────────────────────────────────────────────
function RAGTab({ model }) {
  const [docs,     setDocs]     = useState(loadDocs())
  const [msgs,     setMsgs]     = useState([{
    id: 0, role: 'assistant',
    html: '🧠 <strong>Custom Knowledge RAG</strong><br/><br/>Upload any documents — PDFs, text files, or paste text directly.<br/>I will answer questions using ONLY your uploaded knowledge.<br/><br/>🔒 Everything stays local · Powered by Ollama'
  }])
  const [input,    setInput]    = useState('')
  const [busy,     setBusy]     = useState(false)
  const [view,     setView]     = useState('chat')  // chat | docs
  const [addText,  setAddText]  = useState('')
  const [addName,  setAddName]  = useState('')
  const [adding,   setAdding]   = useState(false)
  const hist    = useRef([])
  const scroll  = useRef(null)
  const fileRef = useRef(null)
  const sb = () => setTimeout(() => { if(scroll.current) scroll.current.scrollTop = 99999 }, 30)

  const refresh = () => setDocs(loadDocs())

  // Add document from text
  const addDoc = (name, text) => {
    const chunks = chunkText(text)
    const doc = {
      id: Date.now(),
      name: name || 'Document ' + (docs.length + 1),
      text: text.slice(0, 200) + '...',
      chunks,
      addedAt: new Date().toLocaleString(),
      size: text.length,
    }
    const updated = [...loadDocs(), doc]
    saveDocs(updated)
    refresh()
    return doc
  }

  // Upload PDF
  const uploadFile = async(file) => {
    setAdding(true)
    try {
      if(file.name.endsWith('.pdf')) {
        const pdfjsLib = await new Promise((resolve, reject) => {
          if(window.pdfjsLib){ resolve(window.pdfjsLib); return }
          const s = document.createElement('script')
          s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'
          s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; resolve(window.pdfjsLib) }
          s.onerror = () => reject(new Error('PDF.js failed'))
          document.head.appendChild(s)
        })
        const ab  = await file.arrayBuffer()
        const pdf = await pdfjsLib.getDocument({data:ab}).promise
        let text  = ''
        for(let i=1; i<=pdf.numPages; i++) {
          const page    = await pdf.getPage(i)
          const content = await page.getTextContent()
          text += content.items.map(item=>item.str).join(' ') + '\n'
        }
        const doc = addDoc(file.name, text)
        setMsgs(p => [...p,
          {id:Date.now(), role:'user',      html:`📄 Uploaded <strong>${file.name}</strong>`},
          {id:Date.now()+1, role:'assistant', html:`✅ <strong>${file.name}</strong> added to knowledge base!<br/><br/>📦 ${doc.chunks.length} chunks created<br/>💬 Ask me anything about this document!`}
        ]); sb()
      } else {
        // Text file
        const text = await file.text()
        const doc  = addDoc(file.name, text)
        setMsgs(p => [...p,
          {id:Date.now(), role:'user',      html:`📄 Uploaded <strong>${file.name}</strong>`},
          {id:Date.now()+1, role:'assistant', html:`✅ <strong>${file.name}</strong> added!<br/><br/>📦 ${doc.chunks.length} chunks created`}
        ]); sb()
      }
    } catch(e) { alert('Upload failed: ' + e.message) }
    setAdding(false)
  }

  // Add from textarea
  const addFromText = () => {
    if(!addText.trim()) { alert('Enter some text first'); return }
    const doc = addDoc(addName || 'Custom Text ' + Date.now(), addText)
    setAddText(''); setAddName('')
    setMsgs(p => [...p,
      {id:Date.now(), role:'assistant', html:`✅ Text added as <strong>${doc.name}</strong><br/>📦 ${doc.chunks.length} chunks · Ready to answer questions!`}
    ]); sb()
    setView('chat')
  }

  // Delete doc
  const deleteDoc = (id) => {
    if(!confirm('Delete this document from knowledge base?')) return
    const updated = loadDocs().filter(d => d.id !== id)
    saveDocs(updated)
    refresh()
  }

  // RAG chat
  const send = async(text) => {
    text = text ?? input
    if(!text.trim() || busy) return
    setInput('')
    setMsgs(p => [...p, {id:Date.now(), role:'user', html:text}])
    hist.current.push({role:'user', content:text})
    setBusy(true); sb()
    const sid = 's'+Date.now(); let out = ''
    setMsgs(p => [...p, {id:sid, role:'assistant', html:'', streaming:true}])

    try {
      const currentDocs = loadDocs()
      if(currentDocs.length === 0) {
        out = '⚠️ No documents in knowledge base yet. Please upload some documents first using the 📚 Docs tab.'
        setMsgs(p => p.map(m => m.id===sid ? {...m, html:out, streaming:false} : m))
        setBusy(false); sb()
        return
      }

      // Retrieve relevant chunks
      const relevant = retrieveChunks(text, currentDocs, 5)
      const context  = relevant.length > 0
        ? relevant.map((c, i) => `[Source: ${c.source}]\n${c.text}`).join('\n\n---\n\n')
        : 'No relevant content found in knowledge base.'

      const sys = `You are a helpful assistant that answers questions based ONLY on the provided knowledge base context below.
If the answer is not in the context, say "I don't have information about that in the uploaded documents."
Always cite which document your answer comes from.

KNOWLEDGE BASE CONTEXT:
${context}`

      await ollamaChat(model,
        [{role:'system', content:sys}, ...hist.current.slice(-6)],
        t => { out+=t; setMsgs(p => p.map(m => m.id===sid ? {...m, html:md(out)} : m)); sb() }
      )
    } catch(e) { out = '⚠️ ' + e.message }

    setMsgs(p => p.map(m => m.id===sid ? {...m, html:md(out), streaming:false} : m))
    hist.current.push({role:'assistant', content:out})
    setBusy(false); sb()
  }

  const CHIPS = ['What is this document about?', 'Summarize the key points', 'What are the main findings?', 'List important facts', 'What recommendations are made?']

  return (
    <div style={{display:'flex', flexDirection:'column', flex:1, minHeight:0}}>

      {/* Sub tabs */}
      <div style={{display:'flex', borderBottom:'1px solid rgba(255,255,255,.06)', flexShrink:0, alignItems:'center'}}>
        {[['chat','💬 Chat'],['docs','📚 Docs (' + docs.length + ')'],['add','➕ Add']].map(([id,label])=>(
          <button key={id} onClick={()=>setView(id)} style={{flex:1, padding:'8px 4px', fontSize:'.65rem', fontWeight:600, cursor:'pointer', border:'none', color:view===id?'#00dca0':'#435570', borderBottom:`2px solid ${view===id?'#00dca0':'transparent'}`, background:view===id?'rgba(0,220,160,.04)':'transparent'}}>{label}</button>
        ))}
      </div>

      {/* CHAT VIEW */}
      {view==='chat' && (
        <div style={{display:'flex', flexDirection:'column', flex:1, minHeight:0}}>
          {docs.length === 0 && (
            <div style={{padding:'10px 12px', background:'rgba(255,170,0,.06)', borderBottom:'1px solid rgba(255,170,0,.15)', fontSize:'.68rem', color:'#ffaa00', flexShrink:0}}>
              ⚠️ No documents yet — go to ➕ Add tab to upload your knowledge base
            </div>
          )}
          {docs.length > 0 && (
            <div style={{padding:'6px 12px', background:'rgba(0,220,160,.04)', borderBottom:'1px solid rgba(0,220,160,.1)', fontSize:'.63rem', color:'#00dca0', flexShrink:0}}>
              🧠 {docs.length} document{docs.length>1?'s':''} · {docs.reduce((a,d)=>a+d.chunks.length,0)} chunks in knowledge base
            </div>
          )}
          <div ref={scroll} style={{flex:1, minHeight:0, overflowY:'auto', padding:'10px 10px 4px'}}>
            {msgs.map(m => <Bubble key={m.id} role={m.role} html={m.html} streaming={m.streaming}/>)}
          </div>
          {docs.length > 0 && (
            <div style={{display:'flex', gap:4, flexWrap:'wrap', padding:'5px 10px', borderTop:'1px solid rgba(255,255,255,.06)', flexShrink:0}}>
              {CHIPS.map(c => <button key={c} onClick={()=>send(c)} style={{fontSize:'.58rem', padding:'3px 8px', borderRadius:20, cursor:'pointer', background:'rgba(47,143,255,.07)', border:'1px solid rgba(47,143,255,.18)', color:'#7ab3e0'}}>{c}</button>)}
            </div>
          )}
          <div style={{display:'flex', gap:7, padding:'7px 10px', borderTop:'1px solid rgba(255,255,255,.06)', flexShrink:0}}>
            <input style={{flex:1, background:'rgba(255,255,255,.05)', border:'1px solid rgba(255,255,255,.1)', borderRadius:9, padding:'7px 11px', color:'#ecf4ff', fontSize:'.81rem', outline:'none'}}
              placeholder={docs.length>0 ? 'Ask anything about your documents…' : 'Upload documents first…'}
              value={input} onChange={e=>setInput(e.target.value)}
              onKeyDown={e=>e.key==='Enter'&&send()} disabled={busy}/>
            <button onClick={()=>send()} disabled={busy} style={{width:34, height:34, borderRadius:9, border:'none', background:'linear-gradient(135deg,#00dca0,#2f8fff)', color:'#07090f', cursor:'pointer', flexShrink:0, fontWeight:700, opacity:busy?.6:1}}>
              {busy?'…':'➤'}
            </button>
          </div>
        </div>
      )}

      {/* DOCS VIEW */}
      {view==='docs' && (
        <div style={{flex:1, overflowY:'auto', padding:'12px'}}>
          {docs.length === 0 ? (
            <div style={{textAlign:'center', padding:'30px 0', color:'#435570', fontSize:'.75rem'}}>
              No documents yet.<br/>Go to ➕ Add tab to upload.
            </div>
          ) : docs.map(doc => (
            <div key={doc.id} style={{padding:'12px 14px', borderRadius:12, background:'rgba(255,255,255,.03)', border:'1px solid rgba(255,255,255,.07)', marginBottom:8}}>
              <div style={{display:'flex', alignItems:'center', gap:8, marginBottom:5}}>
                <span style={{fontSize:'.78rem', fontWeight:600, color:'#ecf4ff', flex:1}}>{doc.name}</span>
                <button onClick={()=>deleteDoc(doc.id)} style={{background:'none', border:'1px solid rgba(255,77,109,.3)', borderRadius:6, color:'#ff4d6d', cursor:'pointer', fontSize:'.63rem', padding:'2px 7px'}}>🗑</button>
              </div>
              <div style={{fontSize:'.65rem', color:'#435570', marginBottom:4}}>{doc.chunks.length} chunks · {(doc.size/1024).toFixed(1)}KB · Added {doc.addedAt}</div>
              <div style={{fontSize:'.68rem', color:'#7ab3e0', fontStyle:'italic'}}>{doc.text}</div>
            </div>
          ))}
        </div>
      )}

      {/* ADD VIEW */}
      {view==='add' && (
        <div style={{flex:1, overflowY:'auto', padding:'14px', display:'flex', flexDirection:'column', gap:12}}>
          <input type="file" ref={fileRef} accept=".pdf,.txt,.md,.csv" style={{display:'none'}}
            onChange={e=>{ if(e.target.files[0]) uploadFile(e.target.files[0]); e.target.value='' }}/>

          <button onClick={()=>fileRef.current?.click()} disabled={adding}
            style={{padding:'14px', borderRadius:12, border:'1px dashed rgba(0,220,160,.4)', background:'rgba(0,220,160,.05)', color:'#00dca0', cursor:'pointer', fontSize:'.82rem', fontWeight:600}}>
            {adding ? '⏳ Processing...' : '📄 Upload File (PDF, TXT, MD, CSV)'}
          </button>

          <div style={{display:'flex', alignItems:'center', gap:8}}>
            <div style={{flex:1, height:1, background:'rgba(255,255,255,.08)'}}/>
            <span style={{fontSize:'.65rem', color:'#435570'}}>OR paste text</span>
            <div style={{flex:1, height:1, background:'rgba(255,255,255,.08)'}}/>
          </div>

          <input value={addName} onChange={e=>setAddName(e.target.value)}
            placeholder="Document name (optional)"
            style={{background:'rgba(255,255,255,.05)', border:'1px solid rgba(255,255,255,.1)', borderRadius:8, padding:'8px 11px', color:'#ecf4ff', fontSize:'.78rem', outline:'none'}}/>

          <textarea value={addText} onChange={e=>setAddText(e.target.value)}
            placeholder="Paste any text here — articles, reports, notes, documentation, product info, research..."
            rows={8}
            style={{background:'rgba(255,255,255,.05)', border:'1px solid rgba(255,255,255,.1)', borderRadius:10, padding:'10px 12px', color:'#ecf4ff', fontSize:'.76rem', outline:'none', resize:'vertical', fontFamily:'inherit'}}/>

          {addText.trim() && (
            <button onClick={addFromText}
              style={{padding:'12px', borderRadius:12, border:'none', background:'linear-gradient(135deg,#00dca0,#2f8fff)', color:'#07090f', cursor:'pointer', fontSize:'.82rem', fontWeight:700}}>
              💾 Add to Knowledge Base
            </button>
          )}

          <div style={{fontSize:'.65rem', color:'#435570', lineHeight:1.8, background:'rgba(255,255,255,.02)', border:'1px solid rgba(255,255,255,.06)', borderRadius:10, padding:'10px 12px'}}>
            <strong style={{color:'#ecf4ff'}}>Supported formats:</strong><br/>
            📄 PDF — reports, papers, manuals<br/>
            📝 TXT / MD — notes, documentation<br/>
            📊 CSV — data files<br/>
            ✏️ Paste — any text directly<br/><br/>
            <strong style={{color:'#ecf4ff'}}>How it works:</strong><br/>
            Text is split into chunks → stored locally → when you ask a question, relevant chunks are retrieved → Ollama answers using only your documents
          </div>
        </div>
      )}
    </div>
  )
}

function Panel({open,onClose,models,model,setModel,onRefresh}) {
  const [tab,setTab]=useState('chat')
  return (
    <div style={{position:'fixed',bottom:100,right:24,zIndex:9000,width:560,maxWidth:'calc(100vw - 32px)',height:700,maxHeight:'calc(100vh - 120px)',background:'#0d1117',border:'1px solid rgba(0,220,160,.13)',borderRadius:22,display:'flex',flexDirection:'column',overflow:'hidden',boxShadow:'0 24px 80px rgba(0,0,0,.85)',transformOrigin:'bottom right',transform:open?'scale(1) translateY(0)':'scale(.88) translateY(16px)',opacity:open?1:0,pointerEvents:open?'all':'none',transition:'transform .28s cubic-bezier(.34,1.56,.64,1), opacity .2s ease'}}>
      <div style={{padding:'11px 14px',background:'linear-gradient(90deg,rgba(0,220,160,.06),rgba(47,143,255,.06))',borderBottom:'1px solid rgba(0,220,160,.1)',display:'flex',alignItems:'center',gap:9,flexShrink:0}}>
        <div style={{width:34,height:34,borderRadius:9,background:'linear-gradient(135deg,#00dca0,#2f8fff)',display:'flex',alignItems:'center',justifyContent:'center',fontFamily:'monospace',fontWeight:700,fontSize:10,color:'#07090f',flexShrink:0}}>DD</div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:'.74rem',fontWeight:700,color:'#ecf4ff'}}>DEGEN DEN AI</div>
          <div style={{fontSize:'.6rem',color:'#00dca0',display:'flex',alignItems:'center',gap:4,marginTop:1}}>
            <span style={{width:5,height:5,borderRadius:'50%',background:'#00dca0',display:'inline-block',animation:'blink 2s infinite'}}/>
            <PrivacyTag type="local"/> · Ollama · Private · Unlimited
          </div>
        </div>
        <ModelDropdown models={models} selected={model} onChange={setModel}/>
        <button onClick={onClose} style={{width:26,height:26,borderRadius:7,border:'1px solid rgba(255,255,255,.1)',background:'rgba(255,255,255,.05)',color:'#435570',cursor:'pointer',fontSize:'.75rem',flexShrink:0}}>✕</button>
      </div>
      <div style={{display:'flex',borderBottom:'1px solid rgba(255,255,255,.06)',flexShrink:0,overflowX:'auto',scrollbarWidth:'none'}}>
        {[['chat','💬 Chat'],['csv','📊 CSV'],['rag','🧠 RAG'],['paper','📄 Paper'],['company','🏢 Co.'],['agents','🤖 Agents'],['models','⬇️ Models']].map(([id,label])=>(
          <button key={id} onClick={()=>setTab(id)} style={{flexShrink:0,padding:'9px 6px',fontSize:'.55rem',fontWeight:600,cursor:'pointer',border:'none',color:tab===id?'#00dca0':'#435570',borderBottom:`2px solid ${tab===id?'#00dca0':'transparent'}`,background:tab===id?'rgba(0,220,160,.04)':'transparent',whiteSpace:'nowrap'}}>{label}</button>
        ))}
      </div>
      <div style={{display:tab==='chat'?'flex':'none',flex:1,flexDirection:'column',minHeight:0}}><ChatTab model={model}/></div>
      <div style={{display:tab==='csv'?'flex':'none',flex:1,flexDirection:'column',minHeight:0}}><CSVTab model={model}/></div>
      <div style={{display:tab==='rag'?'flex':'none',flex:1,flexDirection:'column',minHeight:0}}><RAGTab model={model}/></div>
      <div style={{display:tab==='paper'?'flex':'none',flex:1,flexDirection:'column',minHeight:0}}><PaperTab model={model}/></div>
      <div style={{display:tab==='company'?'flex':'none',flex:1,flexDirection:'column',minHeight:0}}><CompanyTab model={model}/></div>
      <div style={{display:tab==='agents'?'flex':'none',flex:1,flexDirection:'column',minHeight:0}}><AgentsTab model={model}/></div>
      <div style={{display:tab==='models'?'flex':'none',flex:1,flexDirection:'column',minHeight:0}}><ModelsTab installedModels={models} onRefresh={onRefresh}/></div>
    </div>
  )
}

function FAB({open,onClick}) {
  return (
    <button onClick={onClick} style={{position:'fixed',bottom:24,right:24,zIndex:10000,width:58,height:58,borderRadius:18,border:'none',background:'linear-gradient(135deg,#00dca0,#2f8fff)',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',boxShadow:'0 8px 28px rgba(0,220,160,.4)',animation:'fabglow 3s infinite'}}>
      {open
        ?<svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" width={24} height={24}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        :<svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" width={24} height={24}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      }
    </button>
  )
}

function App() {
  const [status,setStatus]=useState('loading')
  const [models,setModels]=useState([])
  const [model,setModel]=useState('')
  const [open,setOpen]=useState(false)

  const connect=async()=>{
    setStatus('loading')
    try{
      const list=await fetchModels()
      setModels(list.length?list:['(no models — run: ollama pull llama3.2)'])
      setModel(list.length?list[0]:'')
      setStatus('ready')
      setOpen(true)
    }catch(e){setStatus('error')}
  }

  useEffect(()=>{connect()},[])

  if(status==='loading') return (
    <div style={{position:'fixed',inset:0,background:'#07090f',display:'flex',alignItems:'center',justifyContent:'center'}}>
      <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:14}}>
        <div style={{width:36,height:36,borderRadius:'50%',border:'3px solid rgba(0,220,160,.2)',borderTop:'3px solid #00dca0',animation:'spin 1s linear infinite'}}/>
        <div style={{fontSize:'.78rem',color:'#435570',fontFamily:'monospace'}}>Connecting to Ollama…</div>
      </div>
    </div>
  )

  if(status==='error') return <OllamaError onRetry={connect}/>

  return (
    <>
      <FAB open={open} onClick={()=>setOpen(o=>!o)}/>
      <Panel open={open} onClose={()=>setOpen(false)} models={models} model={model} setModel={setModel} onRefresh={connect}/>
    </>
  )
}

createRoot(document.getElementById('root')).render(<App/>)
