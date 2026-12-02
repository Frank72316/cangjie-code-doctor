// Inclusive integer domains from the published solve contracts. All arithmetic
// stays within JavaScript's exact integer range for these bounds.
export const domains = {
  'pulse-before-gate': {
    a:[1,300], b:[1,30],
    expected(a,b) {
      // Exclude the pulse at the instant of closure.
      return Math.floor((a-1)/b);
    }
  },
  'nearest-even-dial': {
    a:[0,240], b:[1,20],
    expected(a,b) {
      const low = Math.floor(a/b), high = low+1;
      const below = a-low*b, above = high*b-a;
      if (below===above) return low%2===0 ? low : high;
      return below<above ? low : high;
    }
  },
  'radix-receipt': {
    a:[0,500], b:[2,10],
    expected(a,b) {
      const digits = [...a.toString(b)].map(Number);
      const sum = digits.reduce((total,digit)=>total+digit,0);
      return b*sum+digits.at(-1);
    }
  },
  'print-tier-cost': {
    a:[0,90], b:[0,90],
    expected(a,b) {
      const standard = Math.min(b,a);
      return 3*standard+5*(b-standard);
    }
  },
  'rail-limit-counter': {
    a:[1,50], b:[0,90],
    expected(a,b) {
      const moved = Math.min(b,a-1);
      return 101*(b-moved)+1+moved;
    }
  },
  'shift-clock': {
    a:[0,23], b:[0,96],
    expected(a,b) {
      const elapsed = a+b;
      return 10*(elapsed%24)+Math.floor(elapsed/24);
    }
  },
  'attendance-waiver': {
    a:[0,120], b:[0,20],
    expected(a,b) {
      return b<3 ? a : a-Math.floor(a/4);
    }
  },
  'culture-growth': {
    a:[0,120], b:[0,6],
    expected(a,b) {
      let total = a;
      for (let round=0;round<b;round++) total += Math.floor(total/10);
      return total-a;
    }
  },
  'gap-exercises': {
    a:[0,100], b:[0,100],
    expected(a,b) {
      const gap = Math.abs(a-b);
      return gap*(gap+1)/2;
    }
  },
  'parcel-badge': {
    a:[0,100], b:[0,40],
    expected(a,b) {
      return a+3*Math.max(0,b-2);
    }
  },
  'ratio-audit': {
    a:[1,90], b:[0,90],
    expected(a,b) {
      // Keep the supplied argument order: when a<b the first swap counts.
      let left=a, right=b, steps=0;
      while (right!==0) {
        [left,right]=[right,left%right];
        steps++;
      }
      return 100*steps+left;
    }
  },
  'last-tile': {
    a:[0,300], b:[1,20],
    expected(a,b) {
      if (a===0) return -1;
      const end = a-1;
      return end-(end%b);
    }
  }
};
