'use strict';

// Register only the selected key, and only remove shortcuts owned by this window.
// Another app can legitimately own an accelerator (e.g. a system input method).
function chatShortcut(registry,open) {
  let bound='';
  function release(){
    if(bound){registry.unregister(bound);bound='';}
  }
  return {
    configure(value){
      const key=value.dock!=='off' && ['Space','J','K'].includes(value.chatKey)
        ? 'CommandOrControl+Alt+'+value.chatKey : '';
      if(key===bound)return;
      release();
      if(!key)return;
      try{
        if(registry.register(key,()=>{if(bound===key)open();}))bound=key;
      }catch{ /* Report the conflict in Settings without disabling other shortcuts. */ }
    },
    get ready(){return !!bound;},
    release
  };
}
module.exports={chatShortcut};
