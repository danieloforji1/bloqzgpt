import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

interface ToolOutput {
  message?: string;
  sessionId?: string;
  responseType?: string;
  transaction?: any;
  marketMovers?: any[];
}

function ChatWidget() {
  const [message, setMessage] = useState<string>('');
  const [sessionId, setSessionId] = useState<string>('');

  useEffect(() => {
    const toolOutput = (window as any).openai?.toolOutput as ToolOutput | undefined;
    if (toolOutput) {
      if (toolOutput.message) {
        setMessage(toolOutput.message);
      }
      if (toolOutput.sessionId) {
        setSessionId(toolOutput.sessionId);
      }
    }
  }, []);

  return (
    <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ 
        background: '#f6f8fb', 
        borderRadius: '12px', 
        padding: '16px',
        border: '1px solid #e1e8ed'
      }}>
        {message ? (
          <div style={{ fontSize: '14px', lineHeight: '1.6', color: '#333' }}>
            {message}
          </div>
        ) : (
          <p style={{ color: '#666', fontSize: '14px' }}>No message content</p>
        )}
      </div>
    </div>
  );
}

// Mount the widget
const rootElement = document.getElementById('root');
if (rootElement) {
  const root = createRoot(rootElement);
  root.render(<ChatWidget />);
}

export default ChatWidget;

