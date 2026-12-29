/* eIsland · GPL-3.0-or-later. */
import type {SshProfile} from './sshSampling';
import zhCN from '../../../../i18n/zh-CN.json';
import zhTW from '../../../../i18n/zh-TW.json';
import jaJP from '../../../../i18n/ja-JP.json';
import enUS from '../../../../i18n/en-US.json';

// Match a complete city label locally. Never translate arbitrary hostnames,
// private notes, directory paths or login fields through an external service.
const clocks=[zhCN,zhTW,jaJP,enUS].map(d=>d.maxExpand.worldClock);
let cities:Map<string,string>|undefined;
function englishLocation(location=''){
  if(!location)return '';
  if(!cities){
    cities=new Map();
    for(const group of ['cityLabels','timezoneLabels'] as const){
      const labels:Record<string,string>=enUS.maxExpand.worldClock[group];
      for(const clock of clocks){
        for(const [key,label] of Object.entries(clock[group])){
          if(labels[key])cities.set(label.toLowerCase(),labels[key]);
        }
      }
    }
  }
  return cities.get(location.trim().toLowerCase())||location;
}

export function displayProfile(p:SshProfile={},locale:string){
  return /^en(?:-|$)/i.test(locale)?{
    ...p,name:p.nameEn||p.name,location:p.locationEn||englishLocation(p.location),note:p.noteEn||p.note,
  }:p;
}
