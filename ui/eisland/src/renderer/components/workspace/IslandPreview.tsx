import {useEffect,useLayoutEffect,useReducer,useRef} from 'react';
import type {CSSProperties} from 'react';
import {model,mountCapsule,subscribeRotation,PERIOD,THRESHOLD,type DockData} from '../../../../../app/island-studio/dock-model.mjs';
import '../../../../../app/island-studio/dock.css';
import './dock-preview.css';

const translations={
  'zh-CN':{
    latency:'连接延迟',good:'良好',slow:'较慢',unknown:'暂无读数',
    detail:'优先显示所选设备的往返延迟。该设备暂无读数时，显示在线设备中的最高延迟。',
    ssh:'SSH 服务器',empty:'连接 SSH 服务器后，可查看 CPU、内存和硬盘使用率。',
    usage:'圆环显示这台服务器的资源使用率，横线表示暂无读数。',cycle:'每 {n} 秒切换一台服务器。',
    off:'灵动岛已关闭',show:'选择停靠位置即可重新显示灵动岛。'
  },
  'zh-TW':{
    latency:'連線延遲',good:'良好',slow:'較慢',unknown:'尚無讀數',
    detail:'優先顯示所選裝置的往返延遲。該裝置尚無讀數時，顯示線上裝置中的最高延遲。',
    ssh:'SSH 伺服器',empty:'連接 SSH 伺服器後，可查看 CPU、記憶體和硬碟使用率。',
    usage:'圓環顯示這台伺服器的資源使用率，橫線表示尚無讀數。',cycle:'每 {n} 秒切換一台伺服器。',
    off:'靈動島已關閉',show:'選擇停駐位置即可重新顯示靈動島。'
  },
  'en-US':{
    latency:'Connection latency',good:'Good',slow:'Slow',unknown:'No reading',
    detail:'Shows the selected device’s round-trip time. If unavailable, the highest reading among online devices is shown.',
    ssh:'SSH servers',empty:'Connect an SSH server to see CPU, RAM and disk usage.',
    usage:'Rings show resource usage on this server. A dash means no reading is available.',cycle:'Switches servers every {n} seconds.',
    off:'Island is off',show:'Select a position to show the island again.'
  },
  'ja-JP':{
    latency:'接続遅延',good:'良好',slow:'遅い',unknown:'データなし',
    detail:'選択したデバイスの往復時間を表示します。測定値がない場合は、オンラインのデバイスで最も高い値を表示します。',
    ssh:'SSH サーバー',empty:'SSH サーバーに接続すると、CPU、メモリ、ディスクの使用率を表示します。',
    usage:'各リングはサーバーの使用率を示します。「—」は測定値がない状態です。',cycle:'{n} 秒ごとにサーバーが切り替わります。',
    off:'アイランドはオフです',show:'配置を選ぶとアイランドを再表示できます。'
  }
};

type PreviewProps=DockData&{dock:string;autoHide?:boolean;placement?:{x:number;y:number}|null};

function MiniCapsule({reading}:{reading:ReturnType<typeof model>}){
  const slot=useRef<HTMLSpanElement>(null);
  const capsule=useRef<ReturnType<typeof mountCapsule>|null>(null);
  useLayoutEffect(()=>{
    if(!slot.current)return;
    const mounted=mountCapsule(slot.current);
    capsule.current=mounted;
    return ()=>{mounted.remove();capsule.current=null;};
  },[]);
  useLayoutEffect(()=>{capsule.current?.render(reading);},[reading]);
  return <span className="ns-preview-device" ref={slot}/>;
}

export default function IslandPreview({dock,placement,autoHide=true,locale,delay,servers}:PreviewProps){
  const lang=translations[locale as keyof typeof translations]??translations['zh-CN'];
  const side=dock==='left'||dock==='right';
  const cycle=side&&!!servers&&servers.length>1;
  const [,repaint]=useReducer((v:number)=>v+1,0);
  useEffect(()=>cycle?subscribeRotation(repaint):undefined,[cycle]);
  const m=model({locale,delay,servers});
  if(dock==='off')return <div className="ns-dock-preview" data-dock="off">
    <strong>{lang.off}</strong><span>{lang.show}</span>
  </div>;
  const floating=dock==='floating'&&placement?{
    '--target-x':placement.x*100+'%','--target-y':placement.y*100+'%'
  } as CSSProperties:undefined;
  return <div className="ns-dock-preview" data-dock={dock} data-auto-hide={autoHide}>
    <div className="ns-preview-screen" aria-hidden="true">
      {side?<MiniCapsule reading={m}/>:<span className="ns-preview-bar" data-quality={m.quality} style={floating}/>}
    </div>
    <div className="ns-preview-copy">
      {side?<><div className="ns-preview-heading">
        <strong title={m.count?m.name:lang.ssh}>{m.count?m.name:lang.ssh}</strong>
        {cycle&&<span>{m.index+1} / {m.count}</span>}
      </div>
        <div className="ns-preview-stats">{m.readings.map(item=>
          <span key={item.id} className={'ns-ring-'+item.id}><i/>{item.label}<b>{item.value}</b></span>)}</div>
        <p>{m.count?lang.usage:lang.empty}{cycle&&' '+lang.cycle.replace('{n}',String(PERIOD/1000))}</p>
      </>:<>
        <div className="ns-preview-heading">
          <strong>{lang.latency}</strong>
          <span data-quality={m.quality}>{m.latency}</span>
        </div>
        <div className="ns-preview-stats">
          <span data-quality="good"><i/>{lang.good} &lt; {THRESHOLD} ms</span>
          <span data-quality="slow"><i/>{lang.slow} ≥ {THRESHOLD} ms</span>
          <span data-quality="unknown"><i/>{lang.unknown}</span>
        </div>
        <p>{lang.detail}</p>
      </>}
    </div>
  </div>;
}
