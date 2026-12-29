/* eIsland · GPL-3.0-or-later. */
import {expect,it} from 'vitest';
import {displayProfile} from '../sshPresentation';
it('uses the world clock city catalogue for English, without rewriting any saved information',()=>{
 const p={name:'东京备份节点',nameEn:'Tokyo Backup',location:'东京',note:'对象存储备份',noteEn:'Object storage backups'};
 expect(displayProfile(p,'en-US')).toMatchObject({name:'Tokyo Backup',location:'Tokyo',note:'Object storage backups'});
 expect(displayProfile(p,'zh-CN')).toEqual(p);
 expect(displayProfile({location:'北京'},'en-US').location).toBe('Beijing');
 expect(displayProfile({location:'新加坡'},'en-GB').location).toBe('Singapore');
 expect(displayProfile({location:'廣州'},'en-US').location).toBe('Guangzhou');
 expect(displayProfile({location:'东京',locationEn:'Tokyo East'},'en-US').location).toBe('Tokyo East');
 expect(displayProfile({location:'北京机房',note:'/data/北京'},'en-US')).toMatchObject({location:'北京机房',note:'/data/北京'});
});
