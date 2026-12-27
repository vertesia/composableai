import { runChartFrame } from '../features/agent/chat/chartFrameRuntime';

/** The parameter of the function that CHART_FRAME_BOOTSTRAP compiles this code into. */
declare const chartFramePort: MessagePort;

runChartFrame(chartFramePort, document.getElementById('root') as HTMLElement);
