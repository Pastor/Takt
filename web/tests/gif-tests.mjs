import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { decodeGif, GifClock, GifCanvas, GIF_SPEEDS } from '../static/gif.js';
import { uploadRefusal } from '../static/file-kinds.js';
const tiny = Uint8Array.from(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==','base64'));

test('GIF parser validates dimensions, truncation, palette and binary size', () => {
  const gif = decodeGif(tiny); assert.equal(gif.frames.length,1); assert.equal(gif.width,1);
  assert.throws(()=>decodeGif(tiny.slice(0,-1)));
  const wrong=tiny.slice(); wrong[0]=0; assert.throws(()=>decodeGif(wrong));
  const huge=tiny.slice(); huge[6]=huge[7]=huge[8]=huge[9]=255; assert.throws(()=>decodeGif(huge));
  assert.equal(uploadRefusal('movie.gif', 32*1024*1024),null);
  assert.equal(uploadRefusal('movie.gif', 32*1024*1024+1).key,'file.tooBig');
});

test('GIF clock retains partial frame on pause and speed change; reset and restart differ', () => {
  let now=0, callback, delay, canceled=0; const draws=[];
  const gif={frames:[{delay:100},{delay:300}],loops:Infinity};
  const clock=new GifClock(gif,(i,reset)=>draws.push([i,reset]),{now:()=>now,schedule:(fn,ms)=>{callback=fn;delay=ms;return 1},cancel:()=>canceled++});
  clock.play(); assert.equal(delay,100); now=40;clock.pause();assert.equal(clock.remaining,60);
  now=1000;clock.play();assert.equal(delay,60);now=1020;clock.setSpeed(2);assert.equal(delay,20);
  now=1040;callback();assert.equal(clock.index,1);assert.equal(delay,150);assert.deepEqual(draws.at(-1),[1,false]);
  clock.reset();assert.equal(clock.playing,false);assert.equal(clock.index,0);assert.deepEqual(draws.at(-1),[0,true]);
  clock.restart();assert.equal(clock.playing,true);assert.equal(delay,50);clock.dispose();assert.equal(clock.playing,false);assert.ok(canceled>0);
});

test('GIF clock observes finite repeat count and restarts after the last frame', () => {
  let callback;const clock=new GifClock({frames:[{delay:10}],loops:1},()=>{},{now:()=>0,schedule:fn=>{callback=fn;return 1},cancel:()=>{}});
  clock.play();callback();assert.equal(clock.playing,false);assert.equal(clock.ended,true);clock.play();assert.equal(clock.ended,false);assert.equal(clock.playing,true);clock.dispose();
});

// Small software canvas verifies actual compositing, including disposal 2/3.
export function softwareCanvas(width,height) {
  const data = new Uint8ClampedArray(width*height*4);
  const context={
    clearRect(x,y,w,h){for(let row=y;row<y+h;row++)for(let col=x;col<x+w;col++)data.fill(0,(row*width+col)*4,(row*width+col+1)*4)},
    fillRect(x,y,w,h){ const rgb=this.fillStyle.match(/\d+/g).map(Number);for(let row=y;row<y+h;row++)for(let col=x;col<x+w;col++)data.set([...rgb,255],(row*width+col)*4)},
    getImageData(x,y,w,h){const out=new Uint8ClampedArray(w*h*4);for(let row=0;row<h;row++)out.set(data.subarray(((y+row)*width+x)*4,((y+row)*width+x+w)*4),row*w*4);return {data:out,width:w,height:h}},
    putImageData(image,x,y){for(let row=0;row<image.height;row++)data.set(image.data.subarray(row*image.width*4,(row+1)*image.width*4),((y+row)*width+x)*4)},
  };
  return {getContext:()=>context,data};
}

test('GIF indexed LZW patches are decoded into the canvas, transparent pixels stay transparent',()=>{
  const gif=decodeGif(tiny), canvas=softwareCanvas(1,1); const renderer=new GifCanvas(canvas,gif);renderer.draw(0);assert.deepEqual([...canvas.data],[0,0,0,0]);
  gif.frames[0].transparent=null;renderer.reset();renderer.draw(0);assert.deepEqual([...canvas.data],[0,0,0,255]);
  gif.frames[0].disposal=3;renderer.reset();renderer.draw(0);renderer.draw(0);assert.deepEqual([...canvas.data],[0,0,0,255]);
  const broken={...gif.frames[0],data:new Uint8Array([255])};gif.frames.push(broken);assert.throws(()=>renderer.draw(1));
});

for (const name of ['disposal']) test(`GIF ${name}: pixels agree with independently decoded Pillow fixtures`, async()=>{
  const gif=decodeGif(new Uint8Array(await readFile(new URL(`./data/gif/${name}.gif`,import.meta.url))));
  const expected=JSON.parse(await readFile(new URL(`./data/gif/${name}.json`,import.meta.url),'utf8'));
  const canvas=softwareCanvas(gif.width,gif.height), renderer=new GifCanvas(canvas,gif);
  for(let repeat=0;repeat<2;repeat++){renderer.reset();for(let i=0;i<gif.frames.length;i++){renderer.draw(i);assert.deepEqual([...canvas.data],expected[i],`frame ${i}, loop ${repeat}`)}}
});

test('GIF deadlines compensate synchronous decoding and timer lateness',()=>{
  let now=0, callback, delay;
  const clock=new GifClock({frames:[{delay:100},{delay:300}],loops:Infinity},()=>{now+=12;},{now:()=>now,schedule:(fn,ms)=>{callback=fn;delay=ms;return 1},cancel:()=>{}});
  clock.play();now+=105;callback();assert.equal(delay,283);clock.dispose();
});

test('GIF first subrectangle preserves native Chromium transparent screen, irrespective of palette background',async()=>{
 const gif=decodeGif(new Uint8Array(await readFile(new URL('./data/gif/background.gif',import.meta.url))));
 const expected=JSON.parse(await readFile(new URL('./data/gif/background.json',import.meta.url),'utf8'));
 const canvas=softwareCanvas(gif.width,gif.height),renderer=new GifCanvas(canvas,gif);renderer.reset();renderer.draw(0);assert.deepEqual([...canvas.data],expected[0]);
});

test('all nine speeds, including 0.01x, preserve GIF time and paused first frame',()=>{
 assert.deepEqual(GIF_SPEEDS,[0.01,0.025,0.05,0.1,0.25,0.5,1,1.5,2]);
 for(const speed of GIF_SPEEDS){
  let delay,now=0,callback;
  const clock=new GifClock({frames:[{delay:100},{delay:200}],loops:Infinity},()=>{}, {now:()=>now,schedule:(fn,ms)=>{callback=fn;delay=ms;return 1},cancel:()=>{}});
  clock.setSpeed(speed);assert.equal(clock.index,0);assert.equal(clock.playing,false);assert.equal(delay,undefined);
  clock.play();assert.equal(delay,100/speed);now=50/speed;clock.pause();assert.equal(clock.remaining,50);
  clock.play();assert.equal(delay,50/speed);now+=50/speed;callback();assert.equal(clock.index,1);assert.equal(delay,200/speed);
  clock.dispose();
 }
});
