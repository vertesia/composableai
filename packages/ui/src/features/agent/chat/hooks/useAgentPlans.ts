import {
    type AgentMessage,
    AgentMessageType,
    closedAgentRequestId,
    type Plan,
    trackAgentConversation,
} from '@vertesia/common';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getWorkstreamId } from '../ModernAgentOutput/utils.js';

interface WorkstreamPlan {
    plan: Plan;
    timestamp: number;
    workstreamId: string;
}

export interface UseAgentPlansResult {
    plans: Array<{ plan: Plan; timestamp: number }>;
    activePlanIndex: number;
    setActivePlanIndex: (index: number) => void;
    workstreamStatusMap: Map<number, Map<string, 'pending' | 'in_progress' | 'completed' | 'skipped'>>;
    showInput: boolean;
    /** Whether the sliding plan panel should be shown */
    showSlidingPanel: boolean;
    setShowSlidingPanel: (show: boolean | ((prev: boolean) => boolean)) => void;
}

type PlanTaskStatus = 'pending' | 'in_progress' | 'completed' | 'skipped';

function getTaskStatuses(plan: Plan): Map<string, PlanTaskStatus> {
    const statuses = new Map<string, PlanTaskStatus>([['main', 'in_progress']]);
    for (const task of plan.plan) {
        if (task && typeof task === 'object' && task.id) statuses.set(task.id.toString(), task.status || 'pending');
    }
    return statuses;
}

/**
 * Hook that extracts plan detection and workstream status management from messages.
 *
 * Key improvement: incremental processing. Instead of scanning ALL messages
 * on every change, tracks `lastProcessedIndex` and only scans new messages.
 *
 * Every workstream keeps its own plans, so a sub-agent's plan never replaces the main one. The hook returns the plans
 * of `workstreamId`, or the main ones when that workstream has none. `all`, the combined view, takes the main ones, or
 * those of the workstream that planned last when main has none.
 */
export function useAgentPlans(
    messages: AgentMessage[],
    interactive: boolean,
    workstreamId = 'main',
): UseAgentPlansResult {
    const [allPlans, setAllPlans] = useState<WorkstreamPlan[]>([]);
    const [activePlanIndex, setActivePlanIndex] = useState<number>(0);
    const [showInput, setShowInput] = useState(interactive);
    const [showSlidingPanel, setShowSlidingPanel] = useState<boolean>(false);

    // Incremental processing: track how far we've scanned
    const lastProcessedIndex = useRef<number>(-1);
    // Track known plans, by workstream and timestamp, to avoid re-adding
    const knownPlans = useRef<Set<string>>(new Set());

    // Reset when messages are cleared (new run)
    useEffect(() => {
        if (messages.length === 0) {
            setAllPlans([]);
            setActivePlanIndex(0);
            // Open automatically only once a plan is available.
            setShowSlidingPanel(false);
            lastProcessedIndex.current = -1;
            knownPlans.current.clear();
        }
    }, [messages.length]);

    // Helper to determine showInput from the latest message
    const updateShowInput = useCallback(
        (msgs: AgentMessage[]) => {
            const lastMessage = msgs[msgs.length - 1];
            if (!lastMessage) return;

            if (lastMessage.type === AgentMessageType.TERMINATED) {
                setShowInput(false);
            } else if (interactive) {
                setShowInput(true);
            } else {
                // One prompt can close, or be answered, while another still waits for its answer.
                const stillAsks =
                    (lastMessage.type === AgentMessageType.QUESTION ||
                        closedAgentRequestId(lastMessage) !== undefined) &&
                    trackAgentConversation(msgs).state === 'waiting_for_answer';
                setShowInput(lastMessage.type === AgentMessageType.REQUEST_INPUT || stillAsks);
            }
        },
        [interactive],
    );

    // Process new messages incrementally
    useEffect(() => {
        if (messages.length === 0) return;

        const startIdx = lastProcessedIndex.current + 1;
        if (startIdx >= messages.length) {
            // No new messages to process, but still check showInput from last message
            updateShowInput(messages);
            return;
        }

        const newPlansToAdd: WorkstreamPlan[] = [];
        for (let i = startIdx; i < messages.length; i++) {
            const message = messages[i];

            if (message.type === AgentMessageType.PLAN) {
                try {
                    let newPlanDetails: Plan | null = null;

                    if (message.details && typeof message.details === 'object') {
                        if (message.details.plan && Array.isArray(message.details.plan)) {
                            newPlanDetails = { plan: message.details.plan } as Plan;
                        }
                    }

                    if (newPlanDetails) {
                        const timestamp =
                            typeof message.timestamp === 'number'
                                ? message.timestamp
                                : new Date(message.timestamp).getTime();

                        const planWorkstreamId = getWorkstreamId(message);
                        const planKey = `${planWorkstreamId}:${timestamp}`;
                        if (!knownPlans.current.has(planKey)) {
                            knownPlans.current.add(planKey);
                            newPlansToAdd.push({ plan: newPlanDetails, timestamp, workstreamId: planWorkstreamId });
                        }
                    }
                } catch (error) {
                    console.error('Failed to parse plan from message:', error);
                }
            }
        }

        lastProcessedIndex.current = messages.length - 1;

        if (newPlansToAdd.length > 0) {
            const newestFirst = newPlansToAdd.reverse();
            setAllPlans((prev) => [...newestFirst, ...prev]);
        }

        updateShowInput(messages);
    }, [messages, updateShowInput]);

    // Like `isInProgress`: a conversation without main messages is a single workstream, which then counts as main.
    const mainMessage = messages.find((message) => getWorkstreamId(message) === 'main') ?? messages[0];
    const mainWorkstreamId = mainMessage ? getWorkstreamId(mainMessage) : 'main';
    const plans = useMemo(() => {
        const plansOf = (id: string | undefined) => allPlans.filter((plan) => plan.workstreamId === id);
        // `all` is the combined view, not a workstream, even if a sub-agent was given that name.
        const ownPlans = workstreamId === 'all' ? [] : plansOf(workstreamId);
        if (ownPlans.length > 0) return ownPlans;
        const mainPlans = plansOf(mainWorkstreamId);
        // The combined view of a run whose main workstream never plans shows the newest plan there is.
        return mainPlans.length > 0 || workstreamId !== 'all' ? mainPlans : plansOf(allPlans[0]?.workstreamId);
    }, [allPlans, mainWorkstreamId, workstreamId]);

    const workstreamStatusMap = useMemo(
        () => new Map(plans.map(({ plan, timestamp }) => [timestamp, getTaskStatuses(plan)])),
        [plans],
    );

    // Go to the newest plan when one arrives or when another workstream's plans show. The panel opens for the first plan
    // and for a newer one of the same workstream, not when the plans shown change to those of another workstream.
    const newestPlan = plans[0];
    const previousNewestPlan = useRef<WorkstreamPlan | undefined>(undefined);
    useEffect(() => {
        const previous = previousNewestPlan.current;
        previousNewestPlan.current = newestPlan;
        setActivePlanIndex(0);
        if (newestPlan && (!previous || previous.workstreamId === newestPlan.workstreamId)) setShowSlidingPanel(true);
    }, [newestPlan]);

    // Auto-show plan panel for the first plan (once only)
    useEffect(() => {
        if (plans.length === 1 && !showSlidingPanel && !sessionStorage.getItem('plan-panel-shown')) {
            const notificationTimeout = setTimeout(() => {
                setShowSlidingPanel(true);
                sessionStorage.setItem('plan-panel-shown', 'true');
            }, 500);
            return () => clearTimeout(notificationTimeout);
        }
    }, [plans.length, showSlidingPanel]);

    return {
        plans,
        activePlanIndex,
        setActivePlanIndex,
        workstreamStatusMap,
        showInput,
        showSlidingPanel,
        setShowSlidingPanel,
    };
}
