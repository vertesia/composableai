import { type AgentMessage, describeResponseContent, type StructuredResponse } from '@vertesia/common';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ResponseSchemaForm, type ResponseSchemaFormProps } from '../../../widgets/form/ResponseSchemaForm.js';
import { getRequestInputFields } from './ModernAgentOutput/requestInputMessages';

export interface RequestInputFormProps
    extends Pick<ResponseSchemaFormProps, 'disabled' | 'fieldsClassName' | 'initialDrafts' | 'onDraftsChange'> {
    message: AgentMessage;
    /** Sends the answer as readable text, which every reader understands, and as its values. */
    onRespond: (text: string, response: StructuredResponse) => void;
}

/** The form of a question that says what its answer looks like, or nothing for any other message. */
function RequestInputForm({ message, onRespond, ...formProps }: RequestInputFormProps) {
    const { t } = useUITranslation();
    const fields = getRequestInputFields(message);
    if (!fields) return null;
    return (
        <ResponseSchemaForm
            fields={fields}
            {...formProps}
            onSubmit={(content) => onRespond(describeResponseContent(fields, content), { action: 'accept', content })}
            onDecline={() => onRespond(t('responseForm.declined'), { action: 'decline' })}
        />
    );
}

/**
 * {@link RequestInputForm} for `AskUserWidget`'s `body`, or `undefined` when the question has no form to show, or when
 * nothing can be sent. The whole text of the message then stands in for it.
 */
export function requestInputFormFor(
    message: AgentMessage,
    onRespond: RequestInputFormProps['onRespond'] | undefined,
    formProps?: Omit<RequestInputFormProps, 'message' | 'onRespond'>,
) {
    if (!onRespond || !getRequestInputFields(message)) return undefined;
    return <RequestInputForm message={message} onRespond={onRespond} {...formProps} />;
}
