import { AgentToolApprovalModes } from '@vertesia/common';
import { Option } from 'commander';

/**
 * `--approval-mode`: how an interactive agent run approves its side-effecting tool actions. Omitted, the run starts
 * in the platform default; the mode can still be changed while the run is open.
 */
export function approvalModeOption(): Option {
    return new Option(
        '--approval-mode <mode>',
        'How the agent approves side-effecting tool actions: ask (ask you first), auto_review (a reviewer approves ' +
            'safe actions and asks you about the rest) or full_control (no approval). Default: the platform default',
    ).choices(AgentToolApprovalModes);
}
