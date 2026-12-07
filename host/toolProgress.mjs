// Agent Host owns the expandable tool row. Keep command text out of its title.
export function toolProgress(parts, emit) {
    const calls = new Map();
    return update => {
        const toolCallId = update.toolCallId;
        if (update.sessionUpdate === 'tool_call') {
            const toolName = 'freehand_cli';
            const displayName = 'Freehand CLI';
            const invocationMessage = 'Running Freehand CLI';
            const toolInput = JSON.stringify(update.rawInput ?? {command:update.title}, null, 2);
            const confirmed = 'not-needed';
            const toolCall = {toolCallId, toolName, displayName, invocationMessage, toolInput, confirmed, status:'running'};
            calls.set(toolCallId, toolCall);
            parts.push({kind:'toolCall', toolCall});
            emit({type:'chat/toolCallStart', toolCallId, toolName, displayName});
            emit({type:'chat/toolCallReady', toolCallId, invocationMessage, toolInput, confirmed});
            return;
        }
        const toolCall = calls.get(toolCallId);
        if (!toolCall) return;
        const success = update.status === 'completed';
        const pastTenseMessage = success ? 'Ran Freehand CLI' : 'Freehand CLI failed';
        const content = (update.content ?? []).map(block => ({type:'text', text:block.content?.text ?? ''}));
        const result = {success, pastTenseMessage, content};
        Object.assign(toolCall, result, {status:'completed'});
        calls.delete(toolCallId);
        emit({type:'chat/toolCallComplete', toolCallId, result});
    };
}
