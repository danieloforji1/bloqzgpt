import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

interface Portfolio {
  totalValue?: number;
  networks?: Array<{
    network: string;
    value: number;
  }>;
  tokens?: Array<{
    symbol: string;
    name: string;
    balance: string;
    value: number;
    network: string;
  }>;
}

interface ToolOutput {
  portfolio?: Portfolio;
  walletAddress?: string;
}

function PortfolioWidget() {
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [walletAddress, setWalletAddress] = useState<string>('');

  useEffect(() => {
    // Safely access window.openai properties to avoid warnings
    const openai = (window as any).openai;
    if (!openai) {
      console.warn('[PortfolioWidget] window.openai not available');
      return;
    }
    
    // Try to get from toolOutput first (legacy)
    const toolOutput = openai.toolOutput as ToolOutput | undefined;
    
    // Also check structuredContent (new format) - safely check if it exists
    const structuredContent = openai.structuredContent;
    
    let portfolioData: Portfolio | null = null;
    
    if (toolOutput?.portfolio) {
      portfolioData = toolOutput.portfolio;
    } else if (structuredContent?.portfolio) {
      portfolioData = structuredContent.portfolio;
    } else if (structuredContent?.overview) {
      // Transform overview format to portfolio format
      const overview = structuredContent.overview;
      
      // Group tokens by network and calculate network totals
      const networkMap = new Map<string, number>();
      const formattedTokens: Array<{
        symbol: string;
        name: string;
        balance: string;
        value: number;
        network: string;
      }> = [];
      
      if (overview.tokens && Array.isArray(overview.tokens)) {
        overview.tokens.forEach((token: any) => {
          const network = token.network || 'unknown';
          const value = parseFloat(token.balanceUSD || token.value || '0');
          
          // Add to network total
          networkMap.set(network, (networkMap.get(network) || 0) + value);
          
          // Add to tokens list
          formattedTokens.push({
            symbol: token.symbol || token.token || 'UNKNOWN',
            name: token.name || token.token || 'Unknown Token',
            balance: token.balance || '0',
            value: value,
            network: network,
          });
        });
      }
      
      // Convert network map to array
      const networks = Array.from(networkMap.entries()).map(([network, value]) => ({
        network,
        value,
      }));
      
      portfolioData = {
        totalValue: parseFloat(overview.totalValue || '0'),
        networks: networks,
        tokens: formattedTokens,
      };
    }
    
    if (portfolioData) {
      setPortfolio(portfolioData);
    }
    
    // Get wallet address
    if (toolOutput?.walletAddress) {
      setWalletAddress(toolOutput.walletAddress);
    } else if (structuredContent?.walletAddress) {
      setWalletAddress(structuredContent.walletAddress);
    }
  }, []);

  const formatValue = (value: number): string => {
    return `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // Calculate total value from tokens if not provided
  const calculatedTotalValue = portfolio?.totalValue || 
    (portfolio?.tokens?.reduce((sum, token) => sum + (token.value || 0), 0) || 0);

  return (
    <div style={{ 
      padding: '0', 
      fontFamily: 'system-ui, -apple-system, sans-serif',
      height: '100%',
      minHeight: '400px',
      background: 'linear-gradient(135deg, #0b0f19 0%, #18122B 100%)',
      display: 'flex',
      flexDirection: 'column',
      position: 'relative',
      overflow: 'hidden',
    }}>
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes pulse {
          0%, 100% { opacity: 0.3; transform: scale(1); }
          50% { opacity: 0.5; transform: scale(1.1); }
        }
        @keyframes slideIn {
          from { opacity: 0; transform: translateX(-10px); }
          to { opacity: 1; transform: translateX(0); }
        }
      `}</style>

      {/* Animated background gradient */}
      <div style={{
        position: 'absolute',
        top: '-50%',
        left: '-50%',
        width: '200%',
        height: '200%',
        background: 'radial-gradient(circle, rgba(162,89,255,0.15) 0%, transparent 70%)',
        animation: 'pulse 4s ease-in-out infinite',
      }} />

      <div style={{
        position: 'relative',
        zIndex: 1,
        padding: '24px',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        animation: 'fadeInUp 0.6s ease-out',
        overflowY: 'auto',
      }}>
        {/* Header */}
        <div style={{
          marginBottom: '24px',
          textAlign: 'center',
          width: '100%',
        }}>
          <h2 style={{
            margin: '0 0 8px 0',
            fontSize: '24px',
            fontWeight: '800',
            background: 'linear-gradient(135deg, #ffffff 0%, #a259ff 100%)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            backgroundClip: 'text',
            letterSpacing: '-0.5px',
          }}>
            Portfolio Summary
          </h2>
          {walletAddress && (
            <div style={{
              fontSize: '11px',
              color: '#a0a0a0',
              fontFamily: 'monospace',
            }}>
              {walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}
            </div>
          )}
        </div>

        {/* Total Value */}
        {calculatedTotalValue > 0 && (
          <div style={{
            marginBottom: '24px',
            padding: '20px',
            background: 'rgba(20, 16, 25, 0.6)',
            borderRadius: '16px',
            border: '1px solid rgba(162, 89, 255, 0.4)',
            backdropFilter: 'blur(24px)',
            boxShadow: '0 0 30px rgba(162, 89, 255, 0.2), inset 0 0 30px rgba(162, 89, 255, 0.1)',
            textAlign: 'center',
            width: '100%',
            maxWidth: '500px',
          }}>
            <div style={{
              fontSize: '11px',
              color: '#a0a0a0',
              marginBottom: '8px',
              textTransform: 'uppercase',
              letterSpacing: '1.5px',
            }}>
              Total Value
            </div>
            <div style={{
              fontSize: '32px',
              fontWeight: '800',
              background: 'linear-gradient(135deg, #ffffff 0%, #a259ff 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              backgroundClip: 'text',
            }}>
              {formatValue(calculatedTotalValue)}
            </div>
          </div>
        )}

        {/* Networks */}
        {portfolio?.networks && portfolio.networks.length > 0 && portfolio.networks.some(n => n.value > 0) && (
          <div style={{ marginBottom: '24px', width: '100%', maxWidth: '500px' }}>
            <h4 style={{
              fontSize: '11px',
              fontWeight: '600',
              color: '#a0a0a0',
              marginBottom: '12px',
              textTransform: 'uppercase',
              letterSpacing: '1.5px',
            }}>
              By Network
            </h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {portfolio.networks
                .filter(n => n.value > 0)
                .map((network, index) => (
                <div
                  key={index}
                  style={{
                    padding: '14px 16px',
                    background: 'rgba(20, 16, 25, 0.6)',
                    borderRadius: '12px',
                    border: '1px solid rgba(162, 89, 255, 0.2)',
                    backdropFilter: 'blur(24px)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    transition: 'all 0.3s ease',
                    animation: `slideIn 0.5s ease-out ${index * 0.1}s both`,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.border = '1px solid rgba(162, 89, 255, 0.4)';
                    e.currentTarget.style.boxShadow = '0 0 20px rgba(162, 89, 255, 0.2)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.border = '1px solid rgba(162, 89, 255, 0.2)';
                    e.currentTarget.style.boxShadow = 'none';
                  }}
                >
                  <span style={{
                    fontWeight: '600',
                    fontSize: '14px',
                    color: '#ffffff',
                    textTransform: 'capitalize',
                  }}>
                    {network.network}
                  </span>
                  <span style={{
                    fontWeight: '700',
                    fontSize: '16px',
                    color: '#a259ff',
                  }}>
                    {formatValue(network.value)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
        
        {/* Tokens */}
        {portfolio?.tokens && portfolio.tokens.length > 0 && portfolio.tokens.some(t => t.value > 0) && (
          <div style={{ width: '100%', maxWidth: '500px' }}>
            <h4 style={{
              fontSize: '11px',
              fontWeight: '600',
              color: '#a0a0a0',
              marginBottom: '12px',
              textTransform: 'uppercase',
              letterSpacing: '1.5px',
            }}>
              Top Holdings
            </h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {portfolio.tokens
                .filter(t => t.value > 0)
                .slice(0, 10)
                .map((token, index) => (
                <div
                  key={index}
                  style={{
                    padding: '14px 16px',
                    background: 'rgba(20, 16, 25, 0.6)',
                    borderRadius: '12px',
                    border: '1px solid rgba(162, 89, 255, 0.2)',
                    backdropFilter: 'blur(24px)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    transition: 'all 0.3s ease',
                    animation: `slideIn 0.5s ease-out ${index * 0.1}s both`,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.border = '1px solid rgba(162, 89, 255, 0.4)';
                    e.currentTarget.style.boxShadow = '0 0 20px rgba(162, 89, 255, 0.2)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.border = '1px solid rgba(162, 89, 255, 0.2)';
                    e.currentTarget.style.boxShadow = 'none';
                  }}
                >
                  <div>
                    <div style={{
                      fontWeight: '700',
                      fontSize: '15px',
                      color: '#ffffff',
                      marginBottom: '4px',
                    }}>
                      {token.symbol}
                    </div>
                    <div style={{
                      fontSize: '12px',
                      color: '#a0a0a0',
                    }}>
                      {token.name} • {token.network}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{
                      fontWeight: '700',
                      fontSize: '16px',
                      color: '#a259ff',
                    }}>
                      {formatValue(token.value)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        
        {/* Empty State */}
        {(!portfolio || calculatedTotalValue === 0 || (!portfolio.tokens || portfolio.tokens.length === 0 || !portfolio.tokens.some(t => t.value > 0))) && (
          <div style={{
            padding: '40px 20px',
            textAlign: 'center',
            color: '#a0a0a0',
            fontSize: '14px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            flex: 1,
            width: '100%',
            maxWidth: '500px',
          }}>
            <div style={{
              width: '60px',
              height: '60px',
              borderRadius: '50%',
              background: 'rgba(162, 89, 255, 0.1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px',
            }}>
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#a259ff" strokeWidth="2">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <line x1="9" y1="9" x2="15" y2="15" />
                <line x1="15" y1="9" x2="9" y2="15" />
              </svg>
            </div>
            <div style={{ marginBottom: '8px', fontWeight: '600', color: '#ffffff' }}>
              No portfolio data available
            </div>
            <div style={{ fontSize: '12px' }}>
              Your wallets may be empty or balances haven't loaded yet
            </div>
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
  root.render(<PortfolioWidget />);
}

export default PortfolioWidget;

