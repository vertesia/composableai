import { createContext } from 'react';

/** Whether a prompt of the run waits for an answer: the questions in the agent's text take none meanwhile. */
export const PromptWaitingContext = createContext(false);
