// Original NotchShare in-app vector artwork. All SVG inputs are constants.
export const paths:Record<string,string>={
 computer:'M4 4H20Q22 4 22 6V15Q22 17 20 17H4Q2 17 2 15V6Q2 4 4 4Z M12 17V21M8 21H16',
 devices:'M11.5 17H4Q2 17 2 15V6Q2 4 4 4H17Q19 4 19 6V8 M9 17V20M6 20H11 M16 10H20Q22 10 22 12V19Q22 21 20 21H16Q14 21 14 19V12Q14 10 16 10Z M17.5 18.4H18.5',
 transfer:'M3 8H21L16 3M21 16H3L8 21', clip:'M8 5H6Q4 5 4 7V19Q4 21 6 21H18Q20 21 20 19V7Q20 5 18 5H16 M9 3H15Q16 3 16 4V6Q16 7 15 7H9Q8 7 8 6V4Q8 3 9 3Z M8 12H16M8 16H13',
 todo:'M21 11V17Q21 21 17 21H7Q3 21 3 17V7Q3 3 7 3H15 M8 11L12 15L21 5',
 ai:'M10 4Q11.4 12.6 19 13Q11.5 14.2 10 22Q9 14.3 1.5 13Q9 12 10 4Z M19 2V8M16 5H22',
 site:'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12 M2 12H22 M12 2C6 6 6 18 12 22C18 18 18 6 12 2Z',
 ssh:'M5 3H19Q21 3 21 5V9Q21 11 19 11H5Q3 11 3 9V5Q3 3 5 3Z M5 13H19Q21 13 21 15V19Q21 21 19 21H5Q3 21 3 19V15Q3 13 5 13Z M7 7H8M7 17H8',
 tools:'M5 3H8Q10 3 10 5V8Q10 10 8 10H5Q3 10 3 8V5Q3 3 5 3ZM16 3H19Q21 3 21 5V8Q21 10 19 10H16Q14 10 14 8V5Q14 3 16 3ZM16 14H19Q21 14 21 16V19Q21 21 19 21H16Q14 21 14 19V16Q14 14 16 14ZM5 14H8Q10 14 10 16V19Q10 21 8 21H5Q3 21 3 19V16Q3 14 5 14Z',
 settings:'M9.7 3.3Q10 2 11 2H13Q14 2 14.3 3.3L14.7 4.8L17 6L18.5 5.6Q19.6 5.2 20.2 6.2L21.5 8.6Q22 9.6 21 10.3L20 11.2V13L21.1 14Q22 14.7 21.5 15.7L20 18Q19.5 19 18.3 18.6L17 18L14.7 19.3L14.3 20.7Q14 22 13 22H11Q10 22 9.7 20.7L9.3 19.3L7 18L5.7 18.6Q4.5 19 4 18L2.5 15.7Q2 14.7 2.9 14L4 13V11L3 10.3Q2 9.6 2.5 8.6L3.8 6.2Q4.4 5.2 5.5 5.6L7 6L9.3 4.8Z M15.5 12A3.5 3.5 0 1 1 8.5 12A3.5 3.5 0 1 1 15.5 12',
 plus:'M5 12H19M12 5V19',minus:'M5 12H19',close:'M6 6L18 18M6 18L18 6',in:'M18 6L6 18V8M6 18H16',out:'M6 18L18 6V16M18 6H8',
 left:'M15 5L8 12L15 19',right:'M9 5L16 12L9 19',prev:'M10 5L3 12L10 19M3 12H21',up:'M5 15L12 8L19 15',down:'M5 9L12 16L19 9',
 check:'M4 12L9 17L20 6',ok:'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M7.8 12L10.6 15L16.8 9',
 menu:'M3 6H21M3 12H21M3 18H21',fold:'M3 7V5Q3 3 5 3H9M15 3H19Q21 3 21 5V7M3 17V19Q3 21 5 21H9M15 21H19Q21 21 21 19V17M9 12H15',
 keyboard:'M4 5H20Q22 5 22 7V17Q22 19 20 19H4Q2 19 2 17V7Q2 5 4 5ZM6 9H6.2M10 9H10.2M14 9H14.2M18 9H18.2M6 12H6.2M10 12H10.2M14 12H14.2M18 12H18.2M8 15.5H16',
 remote:'M11 17H4Q2 17 2 15V6Q2 4 4 4H20Q22 4 22 6V12M9 17V20M6 20H12M14 11L22 15L18.8 16.5L17 20Z M19 17L22 21',
 folder:'M2 8V6Q2 4 4 4H9L12 7H20Q22 7 22 9V18Q22 20 20 20H4Q2 20 2 18ZM2 10H22',
 link:'M10 7L13 4A5 5 0 0 1 20 11L17 14M14 17L11 20A5 5 0 0 1 4 13L7 10M8 16L16 8',
 reset:'M4 10A8.5 8.5 0 1 1 5 17M4 4V10H10',
 bell:'M5 10Q5 4 12 4Q19 4 19 10V13L21 17H3L5 13ZM10 20Q12 22 14 20M12 2V4',
 mail:'M5 5H19Q22 5 22 8V16Q22 19 19 19H5Q2 19 2 16V8Q2 5 5 5Z M3 7L11 13Q12 13.8 13 13L21 7',
 look:'M12 2A10 10 0 1 1 12 22A10 10 0 1 1 12 2ZM12 2V22M15 5V19M18 6V18M21 9V15',
 island:'M7 6H17A6 6 0 1 1 17 18H7A6 6 0 1 1 7 6ZM7 12H8',
 layout:'M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3ZM10 3V21M14 8H17M14 12H17',
 clock:'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M12 6V12L16 15',
 info:'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M12 10V17M12 6V6.3',
 photo:'M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3ZM3 16L8 11L13 16L16 13L21 18M15 8A1 1 0 1 1 15 6A1 1 0 1 1 15 8',
 calc:'M7 2H17Q20 2 20 5V19Q20 22 17 22H7Q4 22 4 19V5Q4 2 7 2ZM8 7H16M8 12H8.2M12 12H12.2M16 12H16.2M8 17H8.2M12 17H12.2M16 16V18',
 favorite:'M6 3H18V21L12 17L6 21Z',download:'M12 3V16M6 10L12 16L18 10M3 17V20H21V17',
 code:'M7 6L2 12L7 18M17 6L22 12L17 18M14 3L10 21',
};
export const logo='<svg class="mark" viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="brand" x2=".64" y2="1"><stop stop-color="#4086ff"/><stop offset="1" stop-color="#164adf"/></linearGradient></defs><rect width="40" height="40" rx="11" fill="url(#brand)"/><path d="M10 28V12Q10 8 13 11L27 29Q30 32 30 28V12" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><path d="M18 18L22 23" fill="none" stroke="#a8ddff" stroke-width="5" stroke-linecap="round"/></svg>';
function vista(key:string,warm=false){
 const colors=warm?['#392081','#9760de','#f0a6d2','#ffdaab','#7730bc','#3821a6','#221765']:['#042171','#1464ce','#5fd5ff','#a4effe','#2689ee','#1342c0','#0e2872'];
 const g=(i:string,list:number[],x='1',y='1')=>'<linearGradient id="'+key+i+'" x1="0" y1="0" x2="'+x+'" y2="'+y+'">'+list.map((c,j)=>'<stop offset="'+j/(list.length-1)+'" stop-color="'+colors[c]+'"/>').join('')+'</linearGradient>';
 return '<defs>'+g('a',[0,1,2,3,2],'.96','.2')+g('b',[3,2,4,0],'.1','1')+g('c',[2,4,5,6],'.7','.65')+g('d',[4,5,6],'.75','.35')+g('e',[2,5,0],'.15','.97')+'</defs>'+
 '<path fill="url(#'+key+'a)" d="M0 0H200V120H0Z"/>'+
 '<path fill="url(#'+key+'b)" d="M-5 28C33 87 107 135 213 11V134H-5Z"/>'+
 '<path fill="url(#'+key+'c)" d="M-5 117Q27 115 68 90C118 57 125 -4 215 -3C152 22 160 134 -5 134Z"/>'+
 '<path fill="url(#'+key+'d)" d="M-5 -7Q60 105 124 113Q175 125 205 56V125H-5Z"/>'+
 '<path fill="url(#'+key+'e)" d="M-6 88Q59 151 141 80T213 51V125H-6Z"/>'+
 '<path fill="none" stroke="#ffffff" stroke-opacity=".24" d="M-4 118C122 92 91 6 212 -3M-6 88Q59 151 141 80T213 51"/>';
}
export function device(key:'self'|'peer',os:string|undefined,warm:boolean){
 const laptop=os==='darwin'||os==='linux';
 const g=(k:string,arr:string[],x='0',y='1')=>'<linearGradient id="'+key+k+'" x2="'+x+'" y2="'+y+'">'+arr.map((c,i)=>'<stop offset="'+(i/(arr.length-1))+'" stop-color="#'+c+'"/>').join('')+'</linearGradient>';
 const screen=(x:number,y:number,w:number,h:number,rx:number)=>'<svg x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" viewBox="0 0 200 120" preserveAspectRatio="none" style="border-radius:'+rx+'px;overflow:hidden">'+vista(key,warm)+'</svg>';
 return '<svg class="hardware" viewBox="0 0 232 150" aria-hidden="true"><defs>'+g('m',['555e72','949cab','f9fafc','cbd1d9'])+g('n',['626b7b','d4d9de','fbfdff','b3bbc7','f3f6f9','8d97a4','525865'],'1','0')+g('l',['e2e7ed','a9b0bb','5a6173'])+'<filter id="'+key+'s" x="-30%" y="-500%" width="160%" height="1100%"><feGaussianBlur stdDeviation="4"/></filter></defs>'+
 '<ellipse cx="116" cy="141" rx="'+(laptop?102:60)+'" ry="2.4" fill="#102047" opacity=".36" filter="url(#'+key+'s)"/>'+
 (laptop?'<rect x="17" y="13" width="198" height="124" rx="9" fill="#11141d" stroke="#727684" stroke-width="1.3"/>'+screen(22,18,188,112,4)+
 (os==='darwin'?'<path d="M100 17H132V20Q132 23 128 23H104Q100 23 100 20Z" fill="#10131a"/>':'<circle cx="116" cy="15.4" r="1.2" fill="#515b6e"/>')+'<path d="M1 134H231Q230 142 219 142H13Q2 142 1 134Z" fill="url(#'+key+'n)"/><path d="M2 135H230Q229 141 217 141H15Q3 141 2 135" fill="url(#'+key+'l)" opacity=".6"/><path fill="#8d929b" d="M97 134H135Q135 137 131 137H101Q97 137 97 134Z"/>':
 '<path d="M100 102H132L136 136L145 140H87L96 136Z" fill="url(#'+key+'m)"/><rect x="84" y="139" width="64" height="2.8" rx="1.4" fill="url(#'+key+'l)"/><rect x="9" y="1" width="214" height="121" rx="7" fill="#141822" stroke="url(#'+key+'n)" stroke-width="1.7"/>'+screen(14,6,204,110,2))+'</svg>';
}
