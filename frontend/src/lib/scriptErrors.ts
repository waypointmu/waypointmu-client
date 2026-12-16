import type { Settings } from '../api/types';

/** Whether script errors go to the Script log ("In the Script log window" or "In both"); off by default. */
export const collectsScriptErrors = (s: Settings): boolean => s.scriptErrors === 'log' || s.scriptErrors === 'both';
