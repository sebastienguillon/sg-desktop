// @ts-check
import { runPrePush } from './hooks.js';

runPrePush(process.argv.slice(2));
