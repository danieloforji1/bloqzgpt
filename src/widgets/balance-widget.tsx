import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

interface TokenBalance {
  tokenAddress: string;
  symbol: string;
  name: string;
  balance: string;
  decimals: number;
  price?: number;
  value?: number;
}

interface ToolOutput {
  network?: string;
  walletAddress?: string;
  balances?: TokenBalance[];
}

function BalanceWidget() {
  const [balances, setBalances] = useState<TokenBalance[]>([]);
  const [network, setNetwork] = useState<string>('');
  const [walletAddress, setWalletAddress] = useState<string>('');

  useEffect(() => {
    // Safely access window.openai properties to avoid warnings
    const openai = (window as any).openai;
    if (!openai) {
      console.warn('[BalanceWidget] window.openai not available');
      return;
    }
    
    // Try to get from toolOutput first (legacy)
    const toolOutput = openai.toolOutput as ToolOutput | undefined;
    
    // Also check structuredContent (new format) - safely check if it exists
    const structuredContent = openai.structuredContent;
    
    // Get data from either source
    const data = structuredContent || toolOutput;
    
    if (data) {
      if (data.balances) {
        // Always set balances, even if they're zero - we want to show them
        setBalances(data.balances);
        console.log('[BalanceWidget] Loaded balances:', data.balances.length, 'tokens');
      }
      if (data.network) {
        setNetwork(data.network);
      }
      if (data.walletAddress) {
        setWalletAddress(data.walletAddress);
      }
    }
  }, []);

  const formatBalance = (balance: string, decimals: number): string => {
    const num = parseFloat(balance) / Math.pow(10, decimals);
    if (num === 0) return '0.00';
    if (num < 0.0001) return num.toExponential(2);
    if (num < 1) return num.toFixed(6);
    return num.toLocaleString(undefined, { maximumFractionDigits: 4 });
  };

  const formatValue = (value?: number): string => {
    if (!value) return 'N/A';
    return `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // Calculate total value
  const totalValue = balances.reduce((sum, token) => sum + (token.value || 0), 0);

  // Get network color based on network name
  const getNetworkColor = (net?: string): string => {
    if (!net) return '#a259ff';
    const netLower = net.toLowerCase();
    if (netLower.includes('ethereum') || netLower.includes('eth')) return '#627EEA';
    if (netLower.includes('polygon') || netLower.includes('matic')) return '#8247E5';
    if (netLower.includes('arbitrum') || netLower.includes('arb')) return '#28A0F0';
    if (netLower.includes('optimism') || netLower.includes('op')) return '#FF0420';
    if (netLower.includes('base')) return '#0052FF';
    if (netLower.includes('solana') || netLower.includes('sol')) return '#9945FF';
    return '#a259ff';
  };

  const networkColor = getNetworkColor(network);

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
        @keyframes shimmer {
          0% { background-position: -1000px 0; }
          100% { background-position: 1000px 0; }
        }
      `}</style>

      {/* Animated background gradient */}
      <div style={{
        position: 'absolute',
        top: '-50%',
        left: '-50%',
        width: '200%',
        height: '200%',
        background: `radial-gradient(circle, ${networkColor}15 0%, transparent 70%)`,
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
        animation: 'fadeInUp 0.6s ease-out',
      }}>
        {/* Header - Enhanced */}
        <div style={{
          marginBottom: '24px',
          textAlign: 'center',
        }}>
          <h2 style={{
            margin: '0 0 12px 0',
            fontSize: '26px',
            fontWeight: '900',
            background: 'linear-gradient(135deg, #ffffff 0%, #a259ff 50%, #6366f1 100%)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            backgroundClip: 'text',
            letterSpacing: '-0.8px',
            textShadow: '0 0 30px rgba(162, 89, 255, 0.3)',
          }}>
            Wallet Balance
          </h2>
          {network && (
            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: '20px',
              background: `linear-gradient(135deg, ${networkColor}20 0%, ${networkColor}10 100%)`,
              border: `1.5px solid ${networkColor}50`,
              fontSize: '11px',
              fontWeight: '700',
              color: networkColor,
              textTransform: 'uppercase',
              letterSpacing: '1.2px',
              boxShadow: `0 0 20px ${networkColor}30, inset 0 0 10px ${networkColor}10`,
            }}>
              <div style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                background: networkColor,
                boxShadow: `0 0 8px ${networkColor}`,
              }} />
              {network}
            </div>
          )}
        </div>

        {/* Wallet Address - More compact and elegant */}
        {walletAddress && (
          <div style={{
            marginBottom: '20px',
            padding: '10px 14px',
            background: 'rgba(20, 16, 25, 0.5)',
            borderRadius: '10px',
            border: `1px solid ${networkColor}30`,
            backdropFilter: 'blur(10px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}>
            <div style={{ flex: 1 }}>
              <div style={{
                fontSize: '9px',
                color: '#888',
                marginBottom: '2px',
                textTransform: 'uppercase',
                letterSpacing: '1.2px',
                fontWeight: '600',
              }}>
                Wallet Address
              </div>
              <div style={{
                fontFamily: 'monospace',
                fontSize: '12px',
                color: '#ffffff',
                fontWeight: '600',
                letterSpacing: '0.5px',
              }}>
                {walletAddress.slice(0, 8)}...{walletAddress.slice(-6)}
              </div>
            </div>
            <div style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              background: `linear-gradient(135deg, ${networkColor}20 0%, ${networkColor}10 100%)`,
              border: `1.5px solid ${networkColor}40`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: `0 0 12px ${networkColor}20`,
            }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={networkColor} strokeWidth="2.5" strokeLinecap="round">
                <rect x="3" y="11" width="18" height="11" rx="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>
          </div>
        )}

        {/* Total Value */}
        {totalValue > 0 && (
          <div style={{
            marginBottom: '24px',
            padding: '20px',
            background: 'rgba(20, 16, 25, 0.6)',
            borderRadius: '16px',
            border: `1px solid ${networkColor}40`,
            backdropFilter: 'blur(24px)',
            boxShadow: `0 0 30px ${networkColor}20, inset 0 0 30px ${networkColor}10`,
            textAlign: 'center',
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
              background: `linear-gradient(135deg, #ffffff 0%, ${networkColor} 100%)`,
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              backgroundClip: 'text',
            }}>
              {formatValue(totalValue)}
            </div>
          </div>
        )}

        {/* Token Balances */}
        {balances.length === 0 ? (
          <div style={{
            padding: '40px 20px',
            textAlign: 'center',
            color: '#a0a0a0',
            fontSize: '14px',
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
              No balances found
            </div>
            <div style={{ fontSize: '12px' }}>
              This wallet has no tokens on {network || 'this network'}
            </div>
          </div>
        ) : (
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            flex: 1,
            overflowY: 'auto',
            paddingRight: '4px',
          }}>
            {balances.map((token, index) => {
              const tokenValue = token.value || 0;
              const balanceNum = parseFloat(token.balance) / Math.pow(10, token.decimals);
              const percentage = totalValue > 0 ? (tokenValue / totalValue) * 100 : 0;
              
              // Display all tokens, including zero balances
              return (
                <div
                  key={index}
                  style={{
                    padding: '18px',
                    background: balanceNum === 0 
                      ? 'rgba(20, 16, 25, 0.4)'
                      : 'rgba(20, 16, 25, 0.7)',
                    borderRadius: '14px',
                    border: balanceNum === 0
                      ? '1px solid rgba(160, 160, 160, 0.15)'
                      : `1px solid ${networkColor}30`,
                    backdropFilter: 'blur(20px)',
                    boxShadow: balanceNum === 0
                      ? '0 0 10px rgba(0, 0, 0, 0.2)'
                      : `0 0 25px ${networkColor}15, inset 0 0 25px ${networkColor}08`,
                    transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                    animation: `slideIn 0.5s ease-out ${index * 0.1}s both`,
                    cursor: balanceNum === 0 ? 'default' : 'pointer',
                    opacity: balanceNum === 0 ? 0.7 : 1,
                  }}
                  onMouseEnter={(e) => {
                    if (balanceNum > 0) {
                      e.currentTarget.style.border = `1px solid ${networkColor}50`;
                      e.currentTarget.style.boxShadow = `0 0 35px ${networkColor}25, inset 0 0 35px ${networkColor}12, 0 4px 12px rgba(0, 0, 0, 0.3)`;
                      e.currentTarget.style.transform = 'translateY(-3px)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (balanceNum > 0) {
                      e.currentTarget.style.border = `1px solid ${networkColor}30`;
                      e.currentTarget.style.boxShadow = `0 0 25px ${networkColor}15, inset 0 0 25px ${networkColor}08`;
                      e.currentTarget.style.transform = 'translateY(0)';
                    }
                  }}
                >
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: balanceNum === 0 ? '0' : '12px',
                  }}>
                    <div style={{ 
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      flex: 1,
                    }}>
                      <div style={{
                        width: '44px',
                        height: '44px',
                        borderRadius: '12px',
                        background: balanceNum === 0 
                          ? `linear-gradient(135deg, rgba(160, 160, 160, 0.2) 0%, rgba(160, 160, 160, 0.1) 100%)`
                          : `linear-gradient(135deg, ${networkColor}40 0%, ${networkColor}20 100%)`,
                        border: balanceNum === 0
                          ? `2px solid rgba(160, 160, 160, 0.3)`
                          : `2px solid ${networkColor}60`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '20px',
                        fontWeight: '800',
                        color: balanceNum === 0 ? '#666' : networkColor,
                        boxShadow: balanceNum === 0 
                          ? 'none'
                          : `0 0 20px ${networkColor}40, inset 0 0 10px ${networkColor}20`,
                        position: 'relative',
                        overflow: 'hidden',
                      }}>
                        {balanceNum === 0 && (
                          <div style={{
                            position: 'absolute',
                            width: '100%',
                            height: '2px',
                            background: 'rgba(160, 160, 160, 0.5)',
                            transform: 'rotate(-45deg)',
                          }} />
                        )}
                        {token.symbol.charAt(0)}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          marginBottom: '4px',
                        }}>
                          <div style={{
                            fontWeight: '800',
                            fontSize: '17px',
                            color: balanceNum === 0 ? '#888' : '#ffffff',
                            letterSpacing: '-0.3px',
                          }}>
                            {token.symbol}
                          </div>
                          {balanceNum === 0 && (
                            <div style={{
                              padding: '2px 6px',
                              borderRadius: '4px',
                              background: 'rgba(160, 160, 160, 0.15)',
                              fontSize: '9px',
                              color: '#888',
                              fontWeight: '600',
                              textTransform: 'uppercase',
                            }}>
                              Zero
                            </div>
                          )}
                        </div>
                        <div style={{
                          fontSize: '11px',
                          color: balanceNum === 0 ? '#666' : '#a0a0a0',
                          fontWeight: '500',
                        }}>
                          {token.name}
                        </div>
                      </div>
                    </div>
                    <div style={{ 
                      textAlign: 'right',
                      minWidth: '100px',
                    }}>
                      <div style={{
                        fontWeight: '800',
                        fontSize: '19px',
                        color: balanceNum === 0 ? '#666' : '#ffffff',
                        marginBottom: '4px',
                        letterSpacing: '-0.3px',
                      }}>
                        {formatBalance(token.balance, token.decimals)}
                      </div>
                      {token.value !== undefined && token.value > 0 ? (
                        <div style={{
                          fontSize: '13px',
                          color: networkColor,
                          fontWeight: '700',
                        }}>
                          {formatValue(token.value)}
                        </div>
                      ) : balanceNum === 0 ? (
                        <div style={{
                          fontSize: '12px',
                          color: '#666',
                          fontWeight: '600',
                        }}>
                          ≈ $0.00
                        </div>
                      ) : null}
                    </div>
                  </div>
                  
                  {/* Value percentage bar */}
                  {totalValue > 0 && token.value !== undefined && (
                    <div style={{
                      height: '4px',
                      background: 'rgba(255, 255, 255, 0.1)',
                      borderRadius: '2px',
                      overflow: 'hidden',
                      position: 'relative',
                    }}>
                      <div style={{
                        height: '100%',
                        width: `${percentage}%`,
                        background: `linear-gradient(90deg, ${networkColor} 0%, ${networkColor}CC 100%)`,
                        borderRadius: '2px',
                        boxShadow: `0 0 8px ${networkColor}60`,
                        transition: 'width 0.6s ease-out',
                      }} />
                    </div>
                  )}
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
  root.render(<BalanceWidget />);
}

export default BalanceWidget;


