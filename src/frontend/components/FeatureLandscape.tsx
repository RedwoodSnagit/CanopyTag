import { memo, useId } from 'react';

// A trail through the canopy. Fixed geometry keeps the skyline still across
// refreshes and avoids shipping a bitmap for each color scheme.
export const FeatureLandscape = memo(function FeatureLandscape() {
  const id = useId().replace(/:/g, '');
  const url = (key: string) => 'url(#' + id + key + ')';
  const ridge = (key: string, points: string, color: string) =>
    <path key={key} fill={color} d={'M' + points + ' V240 H0 Z'} />;
  function trees(n: number, start: number, width: number, base: (x:number) => number, size: number, color: string) {
    return Array.from({ length: n }, (_, i) => {
      const x = start + (i + .36 * Math.sin(i * 193.45)) * width / n;
      const scale = size * (.33 + .32*(Math.sin(4.312*i) + 1) + .13*Math.cos(i*12.19));
      return <use key={i} href={'#' + id + 'fir'} fill={color}
        transform={`translate(${x.toFixed(1)} ${(base(x)+2).toFixed(1)}) scale(${scale.toFixed(2)})`} />;
    });
  }
  return <svg aria-hidden="true" className="fr-landscape" viewBox="0 0 900 230" preserveAspectRatio="xMaxYMid slice">
    <defs>
      <linearGradient id={id+'sky'} x2="0" y2="1">
        <stop stopColor="var(--sky)" /><stop offset=".69" stopColor="var(--mist)" />
      </linearGradient>
      <linearGradient id={id+'fade'}>
        <stop stopColor="var(--hero)" /><stop offset=".29" stopColor="var(--hero)" stopOpacity=".8" />
        <stop offset=".61" stopColor="var(--hero)" stopOpacity="0" />
      </linearGradient>
      <path id={id+'fir'} d="M0 -54 L-3 -39 -1 -40 -6 -31 -3 -32 -8 -24 -5 -25 -10 -17 -6 -18 -12 -10 -7 -11 -14 -3 -2 -5 -2 1 2 1 2 -5 13 -3 8 -11 12 -10 6 -19 10 -17 5 -26 8 -24 3 -33 6 -31 1 -41 3 -39Z" />
    </defs>
    <path fill={url('sky')} d="M0 0h900v230H0z"/>
    <circle cx="635" cy="79" r="49" fill="#ffc978" opacity=".18"/>
    <circle cx="635" cy="79" r="36" fill="var(--sun)" />
    <g fill="var(--mist)" opacity=".78">
      <path d="M268 72h177q-4-6-29-5-18-12-35-6-25-18-58 4-42 0-55 7ZM601 93h136q-12-8-38-7-7-13-38-7-24 0-29 10Z"/>
    </g>
    {ridge('far-peaks','0 143L231 115 272 121 339 88 357 92 395 76 405 79 418 73 458 91 491 78 516 82 543 69 598 100 634 109 670 96 734 88 900 47','var(--peak-far)')}
    {ridge('mountains','0 182L285 149 340 134 385 138 437 106 466 94 479 98 510 79 523 81 545 57 557 66 567 63 598 91 616 96 635 111 662 119 706 94 716 96 754 70 793 81 859 52 900 83','var(--peak)')}
    <path fill="var(--snow)" d="M466 94l13 4 31-19 13 2 22-24 12 9 10-3 31 28-26-12-10 3-14-12-15 23 2-14-17 15-5-5-35 21 7-9ZM706 94l10 2 38-26 39 11-35-3-14 11 6-9-25 18Z"/>
    <path fill="var(--peak-dark)" d="M544 59l14 14 13 6 24 20 21-3 39 26-49 21-80-11-14-15 35-32-2-13-12 20Z"/>
    {ridge('valley','0 172Q185 145 315 155T552 129Q590 120 617 130T770 109L900 98','var(--far)')}
    <path d="M495 141Q580 118 644 137T847 126V200H446Z" fill="var(--mist)" opacity=".42"/>
    {trees(104,335,570,x=>148 + 16*Math.sin(x/65) - .12*(x-640),.38,'var(--mid)')}
    {ridge('woods','0 166Q330 118 491 165T757 128L900 96','var(--mid)')}
    <path d="M0 168 Q275 129 446 139 T617 159 Q691 130 900 156V240H0Z" fill="var(--hill)"/>
    {trees(70,180,330,x=>132+.00057*(x-324)**2,.69,'var(--pine)')}
    <path d="M0 185 Q314 78 548 169 Q645 204 900 125V234H0Z" fill="var(--pine)"/>
    <path d="M401 235 Q458 178 603 166 Q712 156 900 115V231Z" fill="var(--meadow)"/>
    <path d="M598 231Q737 196 635 190C524 186 598 163 650 158Q564 176 646 181C741 187 759 199 689 231Z" fill="var(--trail)"/>
    <path d="M710 234Q771 181 900 155V236ZM0 204Q314 135 550 221L588 240H0Z" fill="var(--near)"/>
    {trees(36,760,151,x=>195-(x-760)*.26,.94,'var(--pine)')}
    {trees(28,745,182,x=>224-(x-745)*.22,1.13,'var(--near)')}
    {trees(15,296,136,x=>192+(x-320)*.17,1,'var(--near)')}
    <g fill="var(--front)">
      <use href={'#'+id+'fir'} transform="translate(842 221) scale(2.7)" />
      <use href={'#'+id+'fir'} transform="translate(884 209) scale(3.6)" />
      <use href={'#'+id+'fir'} transform="translate(793 234) scale(1.74)" />
      <use href={'#'+id+'fir'} transform="translate(463 223) scale(1.72)" />
      <path d="M715 235q119-26 185-55v55Z"/>
    </g>
    <path d="M427 46q6 0 9 4 3-6 11-7m-46 22q4-1 7 2 2-4 7-5m40-32q4 0 6 3 2-4 8-5" fill="none" stroke="var(--pine)" strokeWidth="1.8" strokeLinecap="round"/>
    <path fill={url('fade')} d="M0 0h900v230H0z"/>
  </svg>;
});
