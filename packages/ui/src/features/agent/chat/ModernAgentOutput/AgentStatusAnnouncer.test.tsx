import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import { AgentStatusAnnouncer } from './AgentStatusAnnouncer';

describe('AgentStatusAnnouncer', () => {
    const announced = () => screen.getByRole('status').textContent;

    it('tells each change of status', () => {
        const view = renderWithProviders(<AgentStatusAnnouncer status="working" />);
        expect(announced()).toBe('The agent is working');
        view.rerender(<AgentStatusAnnouncer status="needsAnswer" />);
        expect(announced()).toBe('The agent is waiting for an answer');
        view.rerender(<AgentStatusAnnouncer status="finished" />);
        expect(announced()).toBe('The agent has finished');
    });

    it('says nothing of a conversation that opens with its work done, nor while its past loads', () => {
        const view = renderWithProviders(<AgentStatusAnnouncer status={undefined} />);
        expect(announced()).toBe('');
        view.rerender(<AgentStatusAnnouncer status="finished" />);
        expect(announced()).toBe('');
        view.rerender(<AgentStatusAnnouncer status="working" />);
        expect(announced()).toBe('The agent is working');
    });
});
