export interface ServerReading {
  name?:string; cpu?:number|null; ram?:number|null; disk?:number|null; online?:boolean; stale?:boolean;
}
export interface DockData {
  delay?:number|null; servers?:readonly ServerReading[]; locale?:string;
}
export const PERIOD:number;
export const THRESHOLD:number;
export function model(data:DockData,now?:number):{
  name:string; count:number; index:number; summary:string; quality:'unknown'|'good'|'slow'; latency:string;
  readings:Array<{id:string;label:string;percent:number|null;value:string}>;
};
export function subscribeRotation(listener:()=>void):()=>void;
export function mountCapsule(parent:HTMLElement):{render(m:ReturnType<typeof model>):void;remove():void};
