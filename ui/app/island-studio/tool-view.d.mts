import type {Data,MailItem,MailView} from './tool-model.mjs'
export function mailRows(mail?:MailView):MailItem[]
export function tileHTML(id:string,locale:string,data?:Data,engine?:string,now?:number):string
export function labels(lang:string):Record<string,string>
export function glyph(app:string):string
export function badge(app:string):string
export function builtinMark(host:string):string|undefined
export function shortcutIcon(item:{icon?:string;label?:string}):string|undefined
