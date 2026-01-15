import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Transak, TransakConfig } from '@transak/ui-js-sdk';

interface TransakParams {
  walletAddress?: string | null;
  defaultCryptoCurrency?: string;
  defaultFiatAmount?: string;
  defaultCryptoAmount?: string;
  defaultFiatCurrency?: string;
  isBuy?: boolean;
  network?: string;
}

interface ToolOutput {
  transakParams?: TransakParams;
  responseType?: 'TRANSAK';
}

function TransakWidget() {
  const widgetRef = useRef<HTMLDivElement>(null);
  const transakInstanceRef = useRef<Transak | null>(null);
  const [isInitializing, setIsInitializing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [params, setParams] = useState<TransakParams | null>(null);
  const [paramsTimeout, setParamsTimeout] = useState(false);

  useEffect(() => {
    const openai = (window as any).openai;
    if (!openai) {
      console.warn('[TransakWidget] window.openai not available');
      return;
    }
    
    const safeRead = <T,>(reader: () => T): T | undefined => {
      try {
        return reader();
      } catch (err) {
        console.warn('[TransakWidget] ⚠️ Host API read failed:', err);
        return undefined;
      }
    };

    const readStructuredContent = () => safeRead(() => openai.structuredContent) as any;
    const readToolOutput = () => safeRead(() => openai.toolOutput) as ToolOutput | undefined;
    const readWidgetState = () => safeRead(() => (typeof openai.getWidgetState === 'function' ? openai.getWidgetState() : undefined)) as any;

    const checkForParams = () => {
      const structuredContent = readStructuredContent();
      const toolOutput = readToolOutput();
      const widgetState = readWidgetState();

    if (structuredContent?.transakParams) {
      console.log('[TransakWidget] ✅ Found transakParams in structuredContent:', structuredContent.transakParams);
      setParams(structuredContent.transakParams);
        return true;
    }
    
    if (toolOutput?.transakParams) {
      console.log('[TransakWidget] ✅ Found transakParams in toolOutput:', toolOutput.transakParams);
      setParams(toolOutput.transakParams);
        return true;
      }

      if (widgetState?.transakParams) {
        console.log('[TransakWidget] ✅ Found transakParams in widgetState:', widgetState.transakParams);
        setParams(widgetState.transakParams);
        return true;
      }

      if (
        structuredContent?.responseType === 'TRANSAK' ||
        toolOutput?.responseType === 'TRANSAK' ||
        widgetState?.responseType === 'TRANSAK'
      ) {
        console.warn('[TransakWidget] ⚠️ Response type is TRANSAK but no transakParams found');
      }

      return false;
    };

    console.log('[TransakWidget] 🔍 Looking for transakParams...');

    if (checkForParams()) {
      return;
    }
    
    let pollCount = 0;
    const maxPolls = 50;
    const pollInterval = setInterval(() => {
      pollCount++;
      if (checkForParams()) {
        clearInterval(pollInterval);
      } else if (pollCount >= maxPolls) {
        clearInterval(pollInterval);
        console.warn('[TransakWidget] ⚠️ Polling timeout - transakParams not available');
        setParamsTimeout(true);
      }
    }, 100);

    return () => clearInterval(pollInterval);
  }, []);

  useEffect(() => {
    if (!params) return;

    // Get user data from authenticated user (wallet address, email, phone)
    const getUserData = (): { walletAddress: string | null; email: string | null; phone: string | null } => {
      // Try to get from window global (set by auth widget)
      const user = (window as any).__BLOQZ_USER__;
      let walletAddress: string | null = null;
      let email: string | null = null;
      let phone: string | null = null;

      if (user) {
        // Get wallet address
        if (user.wallets && user.wallets.length > 0) {
          // Find wallet for the specified network
          const network = params.network?.toLowerCase() || 'ethereum';
          const wallet = user.wallets.find((w: any) => {
            const walletNetwork = w.network?.toLowerCase() || '';
            if (network === 'solana') {
              return walletNetwork.includes('solana');
            } else {
              return walletNetwork.includes('eip155') || walletNetwork === network;
            }
          });
          walletAddress = wallet?.address || user.wallets[0]?.address || null;
        }

        // Get email from backend user object (stored from Privy)
        if (user.email) {
          email = user.email;
        }

        // Get phone from user preferences or linkedAccounts (if available)
        // Phone might be in preferences.privyLinkedAccounts or we need to check Privy directly
        if (user.preferences?.phone) {
          phone = user.preferences.phone;
        }
      }

      // Also try to get from Privy directly (if available in this context)
      try {
        const privyUser = (window as any).privy?.user;
        if (privyUser?.linkedAccounts) {
          const emailAccount = privyUser.linkedAccounts.find((acc: any) => acc.type === 'email');
          const phoneAccount = privyUser.linkedAccounts.find((acc: any) => acc.type === 'phone');
          
          if (emailAccount && !email) {
            email = emailAccount.address || emailAccount.email || null;
          }
          if (phoneAccount && !phone) {
            phone = phoneAccount.number || phoneAccount.phone || null;
          }
        }
      } catch (e) {
        // Privy not available in this context, that's okay
      }

      return { walletAddress, email, phone };
    };

    const userData = getUserData();
    const walletAddress = params.walletAddress || userData.walletAddress;
    const isBuy = params.isBuy !== undefined ? params.isBuy : true;

    // For BUY mode, wallet address is required
    if (isBuy && !walletAddress) {
      setError('Wallet address is required for buying. Please connect your wallet first.');
      return;
    }

    // Cleanup existing instance
    if (transakInstanceRef.current) {
      try {
        transakInstanceRef.current.close();
      } catch (e) {
        console.error('Error closing existing Transak instance:', e);
      }
      transakInstanceRef.current = null;
    }

    setIsInitializing(true);
    setError(null);

    // Generate unique order ID
    const partnerOrderId = `BLOQZ-CHATGPT-${Date.now()}`;

    // Map network names to Transak format
    const networkMap: Record<string, string> = {
      ethereum: 'ethereum',
      polygon: 'polygon',
      arbitrum: 'arbitrum',
      optimism: 'optimism',
      base: 'base',
      solana: 'solana',
      bsc: 'bsc',
    };

    const transakNetwork = params.network 
      ? networkMap[params.network.toLowerCase()] || 'ethereum' 
      : 'ethereum';

    // Get API key from environment (injected by server)
    const apiKey = (window as any).TRANSAK_API_KEY || 'b9704b22-eb27-4c3c-a209-19fc71470cb0';
    const environment = (window as any).TRANSAK_ENVIRONMENT || 'STAGING';
    
    const baseUrl = environment === 'PRODUCTION' 
      ? 'https://global.transak.com' 
      : 'https://global-stg.transak.com';
    
    // Build parameters
    const urlParams = new URLSearchParams();
    urlParams.set('apiKey', apiKey);
    urlParams.set('exchangeScreenTitle', isBuy ? 'Buy Crypto with Bloqz' : 'Sell Crypto with Bloqz');
    urlParams.set('hideMenu', 'true');
    urlParams.set('productsAvailed', isBuy ? 'BUY' : 'SELL');
    urlParams.set('partnerOrderId', partnerOrderId);
    urlParams.set('themeColor', 'a259ff');
    urlParams.set('colorMode', 'DARK');
    urlParams.set('widgetHeight', '625px');
    urlParams.set('widgetWidth', '100%');
    urlParams.set('network', transakNetwork);

    // Pre-fill user email/phone to streamline KYC (if available)
    // This makes the process smoother - user doesn't need to re-enter info
    // Note: Transak requires KYC for fiat-to-crypto purchases (regulatory requirement)
    // but we can pre-fill their data so they don't have to re-enter everything
    if (userData.email) {
      urlParams.set('email', userData.email);
      console.log('[TransakWidget] ✅ Pre-filling email from Privy:', userData.email);
    }
    if (userData.phone) {
      urlParams.set('phoneNumber', userData.phone);
      console.log('[TransakWidget] ✅ Pre-filling phone from Privy:', userData.phone);
    }
    
    // Log what user data we have
    console.log('[TransakWidget] User data available:', {
      hasWallet: !!walletAddress,
      hasEmail: !!userData.email,
      hasPhone: !!userData.phone,
      walletAddress: walletAddress ? `${walletAddress.substring(0, 6)}...${walletAddress.substring(38)}` : 'N/A',
    });

    if (isBuy) {
      // BUY mode parameters
      if (walletAddress) {
        urlParams.set('walletAddress', walletAddress);
      }
      urlParams.set('defaultCryptoCurrency', params.defaultCryptoCurrency || 'ETH');
      urlParams.set('defaultFiatCurrency', params.defaultFiatCurrency || 'USD');
      if (params.defaultFiatAmount) {
        urlParams.set('defaultFiatAmount', String(params.defaultFiatAmount));
      }
    } else {
      // SELL mode parameters - CRITICAL: NO walletAddress
      urlParams.set('cryptoCurrencyCode', params.defaultCryptoCurrency || 'ETH');
      urlParams.set('fiatCurrency', params.defaultFiatCurrency || 'USD');
      if (params.defaultCryptoAmount) {
        urlParams.set('defaultCryptoAmount', String(params.defaultCryptoAmount));
      }
      // Ensure walletAddress is NOT in SELL mode
      if (urlParams.has('walletAddress')) {
        urlParams.delete('walletAddress');
      }
    }

    const widgetUrl = `${baseUrl}?${urlParams.toString()}`;

    console.log('[TransakWidget] Initializing:', {
      mode: isBuy ? 'BUY' : 'SELL',
      network: transakNetwork,
      walletAddress: isBuy ? walletAddress : 'N/A (SELL mode)',
      url: widgetUrl.substring(0, 200),
    });

    // Configure Transak SDK
    const transakConfig: TransakConfig = {
      widgetUrl,
    };

    try {
      // Initialize Transak SDK
      const transak = new Transak(transakConfig);
      transakInstanceRef.current = transak;

      // Set up event listeners
      Transak.on(Transak.EVENTS.TRANSAK_WIDGET_CLOSE_REQUEST, () => {
        console.log('[TransakWidget] Close requested');
      });

      Transak.on(Transak.EVENTS.TRANSAK_WIDGET_CLOSE, () => {
        console.log('[TransakWidget] Closed');
      });

      Transak.on(Transak.EVENTS.TRANSAK_ORDER_SUCCESSFUL, (orderData: any) => {
        console.log('[TransakWidget] Order successful:', orderData);
        
        // Notify ChatGPT of successful order
        // Update widget state (safely check if method exists)
        const openai = (window as any).openai;
        if (openai && typeof openai.setWidgetState === 'function') {
          try {
            openai.setWidgetState({
            orderComplete: true,
            orderId: orderData.id,
            type: isBuy ? 'buy' : 'sell',
            });
          } catch (e) {
            console.warn('[TransakWidget] Could not set widget state:', e);
          }
        }
        });

      Transak.on(Transak.EVENTS.TRANSAK_ORDER_FAILED, (orderData: any) => {
        console.log('[TransakWidget] Order failed:', orderData);
        setError('Order failed. Please try again.');
      });

      // Initialize the widget
      transak.init();
      setIsInitializing(false);
    } catch (err: any) {
      console.error('[TransakWidget] Error initializing:', err);
      setError(err.message || 'Failed to initialize Transak widget');
      setIsInitializing(false);
    }

    // Cleanup
    return () => {
      if (transakInstanceRef.current) {
        try {
          transakInstanceRef.current.close();
        } catch (e) {
          console.error('Error closing Transak widget:', e);
        }
        transakInstanceRef.current = null;
      }
    };
  }, [params]);

  // Loading state
  if (isInitializing) {
    return (
      <div style={{
        padding: '40px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        height: '100%',
        minHeight: '400px',
        background: 'linear-gradient(135deg, #0b0f19 0%, #18122B 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#ffffff',
      }}>
        <div style={{
          width: '60px',
          height: '60px',
          border: '4px solid rgba(162, 89, 255, 0.3)',
          borderTop: '4px solid #a259ff',
          borderRadius: '50%',
          animation: 'spin 1s linear infinite',
          marginBottom: '20px',
        }} />
        <div style={{ fontSize: '16px', fontWeight: '600', marginBottom: '8px' }}>
          Opening {params?.isBuy ? 'Buy' : 'Sell'} Interface...
        </div>
        <div style={{ fontSize: '12px', color: '#a0a0a0' }}>
          Please wait while we load Transak
        </div>
        <style>{`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );
  }

  // Error state
  if (error) {
    return (
      <div style={{
        padding: '40px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        height: '100%',
        minHeight: '400px',
        background: 'linear-gradient(135deg, #0b0f19 0%, #18122B 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#ffffff',
        textAlign: 'center',
      }}>
        <div style={{
          width: '60px',
          height: '60px',
          borderRadius: '50%',
          background: 'rgba(255, 59, 48, 0.2)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: '20px',
        }}>
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#ff3b30" strokeWidth="2">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        </div>
        <div style={{ fontSize: '16px', fontWeight: '600', marginBottom: '8px' }}>
          Error
        </div>
        <div style={{ fontSize: '14px', color: '#a0a0a0', maxWidth: '300px' }}>
          {error}
        </div>
      </div>
    );
  }

  // Params never arrived
  if (!params && paramsTimeout) {
    return (
      <div style={{
        padding: '40px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        height: '100%',
        minHeight: '240px',
        background: 'linear-gradient(135deg, #0b0f19 0%, #18122B 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#ffffff',
        textAlign: 'center',
      }}>
        <div style={{ fontSize: '14px', color: '#a0a0a0', maxWidth: '320px' }}>
          We didn’t receive the Transak parameters from the tool response. Please retry the request.
        </div>
      </div>
    );
  }

  // Widget container (Transak SDK creates its own modal)
  return (
    <div 
      ref={widgetRef}
      id="transak-widget-container"
      style={{ 
        width: '100%',
        minHeight: '720px',
        height: '720px',
      }}
    />
  );
}

// Mount the widget
const rootElement = document.getElementById('root');
if (rootElement) {
  const root = createRoot(rootElement);
  root.render(<TransakWidget />);
}

export default TransakWidget;

