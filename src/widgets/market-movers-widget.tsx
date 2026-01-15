import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

interface MarketMover {
  name: string;
  symbol: string;
  price: number;
  change: number;
}

interface ToolOutput {
  type?: 'trending' | 'gainers' | 'losers';
  marketMovers?: MarketMover[];
}

function MarketMoversWidget() {
  const [movers, setMovers] = useState<MarketMover[]>([]);
  const [type, setType] = useState<'trending' | 'gainers' | 'losers'>('trending');

  useEffect(() => {
    const toolOutput = (window as any).openai?.toolOutput as ToolOutput | undefined;
    if (toolOutput) {
      if (toolOutput.marketMovers) {
        setMovers(toolOutput.marketMovers);
      }
      if (toolOutput.type) {
        setType(toolOutput.type);
      }
    }
  }, []);

  const formatPrice = (price: number): string => {
    if (price >= 1000) {
      return `$${(price / 1000).toFixed(2)}K`;
    }
    return `$${price.toFixed(2)}`;
  };

  const getTitle = (): string => {
    switch (type) {
      case 'trending':
        return 'Trending Now';
      case 'gainers':
        return 'Top Gainers';
      case 'losers':
        return 'Top Losers';
      default:
        return 'Market Movers';
    }
  };

  return (
    <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ 
        background: '#f6f8fb', 
        borderRadius: '12px', 
        padding: '16px',
        border: '1px solid #e1e8ed'
      }}>
        <h3 style={{ margin: '0 0 16px 0', fontSize: '16px', fontWeight: '600' }}>
          {getTitle()}
        </h3>
        
        {movers.length === 0 ? (
          <p style={{ color: '#666', fontSize: '14px' }}>No market data available</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {movers.map((coin, index) => {
              const isPositive = coin.change > 0;
              return (
                <div
                  key={index}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '12px',
                    background: '#fff',
                    borderRadius: '8px',
                    border: '1px solid #e1e8ed',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{ 
                      width: '24px', 
                      height: '24px', 
                      borderRadius: '12px',
                      background: isPositive ? '#10b981' : '#ef4444',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#fff',
                      fontSize: '12px',
                      fontWeight: '600'
                    }}>
                      {index + 1}
                    </div>
                    <div>
                      <div style={{ fontWeight: '600', fontSize: '14px' }}>
                        {coin.name}
                      </div>
                      <div style={{ fontSize: '12px', color: '#666' }}>
                        {coin.symbol}
                      </div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: '600', fontSize: '14px' }}>
                      {formatPrice(coin.price)}
                    </div>
                    <div style={{ 
                      fontSize: '12px', 
                      color: isPositive ? '#10b981' : '#ef4444',
                      fontWeight: '500'
                    }}>
                      {isPositive ? '+' : ''}{coin.change.toFixed(2)}%
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// Mount the widget
const rootElement = document.getElementById('root');
if (rootElement) {
  const root = createRoot(rootElement);
  root.render(<MarketMoversWidget />);
}

export default MarketMoversWidget;

