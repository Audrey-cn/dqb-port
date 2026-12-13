// Match sources that actually started to their registered voices, ignoring
// downloads, queued requests, and voices the mixer denied.
export async function listenForInteractions(page) {
  await page.addInitScript(()=>{
    window.interactionSounds=[];
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){
      const result=start.apply(this,args);
      const time=this.context.currentTime;
      queueMicrotask(()=>{
        const voice=window.dqbAudio?.voices.find(v=>v.source===this);
        if(voice&&/^se_(?:kettei|kettei_craft|Item|item_pickup|lock)$/.test(voice.slot.cue))
          window.interactionSounds.push({cue:voice.slot.cue,time});
      });
      return result;
    };
  });
}
