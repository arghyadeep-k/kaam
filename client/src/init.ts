import { z } from 'zod';

// Zod's JIT compiles validators with new Function(), which a strict CSP reports as an eval violation.
z.config({ jitless: true });
