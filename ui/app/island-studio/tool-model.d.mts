export type Item={id:string;x:number;y:number}
export type Timer={deadline:number;remaining:number;completed:boolean}
export type Shortcut={id:string;name:string;label?:string;icon?:string;folder?:boolean;available:boolean}
export type Data={shortcuts?:Shortcut[];icons?:Record<string,string>;note?:string;timer?:Timer;cities?:{timezone:string;label:string}[];links?:{name:string;host:string;key:string}[];error?:string}
export const GRID:number,engines:string[],apps:string[],suites:string[],catalog:string[]
export const widgets:Record<string,[string,number,number]>
export function tile(id:string):{app:string;w:number;h:number}|null
export function initialGrid():Item[]
export function cells(item:Item):number[]
export function validGrid(items:unknown):items is Item[]
export function placement(items:Item[],id:string,x:number,y:number):{next:Item[]|null;spots:number[];blocked:number[];collisions:Item[]}
export function place(items:Item[],id:string,x:number,y:number):Item[]|null
export function firstFit(items:Item[],id:string):Item[]|null
export function timerText(timer?:Timer,now?:number):string
