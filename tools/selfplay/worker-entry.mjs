// Plain-JS entry so worker threads can enable the tsx loader before importing TypeScript.
import { register } from 'tsx/esm/api';

register();
await import('./worker.ts');
