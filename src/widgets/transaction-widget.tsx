import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { usePrivy, useWallets } from '@privy-io/react-auth';
import { PrivyProvider } from '@privy-io/react-auth';
import { base, polygon, arbitrum, optimism, mainnet } from 'viem/chains';
import { createWalletClient, custom, parseEther } from 'viem';
import { Transak, TransakConfig } from '@transak/ui-js-sdk';

interface Transaction {
  type?: string;
  from?: string;
  to?: string;
  amount?: string;
  token?: {
    symbol?: string;
    name?: string;
    address?: string;
    decimals?: number;
  };
  network?: string;
  gasEstimate?: string;
  data?: string;
  params?: {
    intent?: string;
    network?: string;
    from?: string;
    amount?: string;
    token?: string;
    data?: {
      sourceNetwork?: string;
      destinationNetwork?: string;
    };
  };
  estimatedGas?: string;
  estimatedFee?: string;
  gas?: string;
  gasPrice?: string;
  unsignedTransaction?: {
    to?: string;
    value?: string;
    data?: string;
    gas?: string;
    gasPrice?: string;
  };
}

interface ToolOutput {
  transaction?: Transaction;
  responseType?: string;
  explanation?: string;
  receiveData?: any;
  transakParams?: any;
}

interface StructuredContent {
  transaction?: Transaction;
  responseType?: string;
  explanation?: string;
  receiveData?: any;
  transakParams?: any;
}

function TransactionWidget() {
  const { authenticated, ready } = usePrivy();
  const { wallets } = useWallets();
  const [transaction, setTransaction] = useState<Transaction | null>(null);
  const [explanation, setExplanation] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [isTransakRequest, setIsTransakRequest] = useState(false);
  const [transakParams, setTransakParams] = useState<any>(null);
  const [transakError, setTransakError] = useState<string | null>(null);
  const [transakInitializing, setTransakInitializing] = useState(false);
  const [actionStatus, setActionStatus] = useState<string>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const transakInstanceRef = useRef<Transak | null>(null);
  const isErrorMessage = (message: string) => {
    const lowered = message.toLowerCase();
    return (
      lowered.includes('error') ||
      lowered.includes('failed') ||
      lowered.includes('unsupported') ||
      lowered.includes('sorry') ||
      lowered.includes('not supported')
    );
  };

  const normalizeTransaction = (raw: Transaction): Transaction => {
    const params = raw.params || {};
    const normalizedToken = raw.token || (params.token ? { symbol: params.token } : undefined);
    return {
      ...raw,
      from: raw.from || params.from,
      to: raw.to || raw.unsignedTransaction?.to,
      amount: raw.amount || params.amount || raw.unsignedTransaction?.value,
      token: normalizedToken,
      network: raw.network || params.network,
      gasEstimate: raw.gasEstimate || raw.estimatedGas || raw.estimatedFee,
    };
  };

  const emitTransactionAction = (action: 'confirm' | 'cancel', data: Transaction) => {
    const openai = (window as any).openai;
    if (openai && typeof openai.setWidgetState === 'function') {
      try {
        openai.setWidgetState({
          transactionAction: action,
          transaction: data,
        });
      } catch (e) {
        console.warn('[TransactionWidget] Could not set widget state:', e);
      }
    }
  };

  const formatTransactionError = (error: any) => {
    const message = typeof error === 'string' ? error : error?.message || 'Transaction failed';
    if (message.toLowerCase().includes('user rejected')) {
      return 'Transaction was rejected in your wallet.';
    }
    if (message.toLowerCase().includes('insufficient funds')) {
      return 'Insufficient funds to complete this transaction.';
    }
    if (message.toLowerCase().includes('network')) {
      return 'Network error. Please try again.';
    }
    return message;
  };

  const confirmTransaction = async (tx: Transaction) => {
    if (!ready || !authenticated) {
      setActionError('Please connect your wallet to continue.');
      return;
    }
    if (!tx.to && !tx.unsignedTransaction?.to) {
      setActionError('Missing recipient address for this transaction.');
      return;
    }

    setIsConfirming(true);
    setActionError(null);

    try {
      const evmWallet = wallets?.find((w: any) => w.chainId?.startsWith('eip155:'));
      if (!evmWallet || !evmWallet.provider) {
        throw new Error('EVM wallet not connected');
      }

      const provider = evmWallet.provider;
      const accounts = await provider.request({ method: 'eth_accounts' });
      const account = accounts?.[0];
      if (!account) {
        throw new Error('No wallet accounts available');
      }

      const to = (tx.unsignedTransaction?.to || tx.to) as `0x${string}`;
      const data = (tx.unsignedTransaction?.data || '0x') as `0x${string}`;
      const valueRaw = tx.unsignedTransaction?.value || tx.amount || '0';
      const value = typeof valueRaw === 'string' && valueRaw.startsWith('0x')
        ? BigInt(valueRaw)
        : parseEther(String(valueRaw || '0'));
      const gas = tx.unsignedTransaction?.gas || tx.gas;
      const gasPrice = tx.unsignedTransaction?.gasPrice || tx.gasPrice;

      const walletClient = createWalletClient({ transport: custom(provider) });
      const hash = await walletClient.sendTransaction({
        account: account as `0x${string}`,
        to,
        value,
        data,
        gas: gas ? BigInt(gas) : undefined,
        gasPrice: gasPrice ? BigInt(gasPrice) : undefined,
      });

      emitTransactionAction('confirm', tx);
      setActionStatus(`✅ Transaction sent. Hash: ${hash}`);

      const openai = (window as any).openai;
      if (openai && typeof openai.setWidgetState === 'function') {
        try {
          openai.setWidgetState({
            transactionAction: 'confirmed',
            transactionHash: hash,
            transaction: tx,
          });
        } catch (e) {
          console.warn('[TransactionWidget] Could not set widget state:', e);
        }
      }
    } catch (error: any) {
      setActionError(formatTransactionError(error));
    } finally {
      setIsConfirming(false);
    }
  };

  useEffect(() => {
    // Check if user is authenticated
    if (ready && !authenticated) {
      setNeedsAuth(true);
      return;
    }
    setNeedsAuth(false);

    const openai = (window as any).openai;
    if (!openai) {
      console.warn('[TransactionWidget] window.openai not available');
      return;
    }

    // Function to check for Transak request
    // Only trust structuredContent/toolOutput (backend-driven).
    const checkForTransakRequest = () => {
      // Priority 1: Check structuredContent (MCP server sets this)
      const structuredContent = openai.structuredContent as StructuredContent | undefined;
      if (structuredContent) {
        // Check if this is a Transak request (buy/sell)
        if (structuredContent.transakParams || structuredContent.responseType === 'TRANSAK') {
          console.log('[TransactionWidget] 🔍 Detected Transak request in structuredContent');
          setIsTransakRequest(true);
          setTransakParams(structuredContent.transakParams);
          if (structuredContent.explanation) {
            setExplanation(structuredContent.explanation);
          }
          return true; // Found Transak request
        }
        
        // Regular transaction from structuredContent
        if (structuredContent.transaction) {
          setTransaction(structuredContent.transaction);
        }
        if (structuredContent.explanation) {
          setExplanation(structuredContent.explanation);
        }
        return false;
      }

      // Priority 2: Check toolOutput (fallback)
      const toolOutput = openai.toolOutput as ToolOutput | undefined;
      if (toolOutput) {
        // Check if this is a Transak request
        if (toolOutput.transakParams || toolOutput.responseType === 'TRANSAK') {
          console.log('[TransactionWidget] 🔍 Detected Transak request in toolOutput');
          setIsTransakRequest(true);
          setTransakParams(toolOutput.transakParams);
          if (toolOutput.explanation) {
            setExplanation(toolOutput.explanation);
          }
          return true; // Found Transak request
        }
        
        // Regular transaction from toolOutput
        if (toolOutput.transaction) {
          setTransaction(toolOutput.transaction);
        }
        if (toolOutput.explanation) {
          setExplanation(toolOutput.explanation);
        }
        return false;
      }

      return false;
    };

    // Check immediately
    if (checkForTransakRequest()) {
      return; // Found Transak request, stop here
    }

    // Poll for structuredContent/toolOutput (it might not be available immediately)
    // ChatGPT sometimes loads the widget before data is set
    let pollCount = 0;
    const maxPolls = 50; // Poll for up to 5 seconds (50 * 100ms) - increased timeout
    const pollInterval = setInterval(() => {
      pollCount++;
      if (checkForTransakRequest()) {
        clearInterval(pollInterval);
        return;
      }
      if (pollCount >= maxPolls) {
        clearInterval(pollInterval);
        console.log('[TransactionWidget] ⚠️ Polling timeout - structuredContent/toolOutput not available');
      }
    }, 100);

    return () => {
      clearInterval(pollInterval);
    };
  }, [ready, authenticated]);

  // If this is a Transak request (buy/sell), set structuredContent for downstream widgets
  useEffect(() => {
    if (isTransakRequest && transakParams) {
      // Log the transakParams being used
      console.log('\n' + '='.repeat(80));
      console.log('[TransactionWidget] 📋 TRANSAK PARAMS RECEIVED:');
      console.log(JSON.stringify(transakParams, null, 2));
      console.log('[TransactionWidget] ═══ PARAM BREAKDOWN ═══');
      console.log('[TransactionWidget]   walletAddress:', transakParams.walletAddress || 'null');
      console.log('[TransactionWidget]   defaultCryptoCurrency:', transakParams.defaultCryptoCurrency || 'N/A');
      console.log('[TransactionWidget]   defaultFiatAmount:', transakParams.defaultFiatAmount || 'N/A');
      console.log('[TransactionWidget]   defaultFiatCurrency:', transakParams.defaultFiatCurrency || 'N/A');
      console.log('[TransactionWidget]   isBuy:', transakParams.isBuy);
      console.log('[TransactionWidget]   network:', transakParams.network || 'N/A');
      console.log('[TransactionWidget] ═══ SOURCE ═══');
      console.log('[TransactionWidget]   Detected from structuredContent:', !!((window as any).openai?.structuredContent?.transakParams));
      console.log('[TransactionWidget]   Detected from toolOutput:', !!((window as any).openai?.toolOutput?.transakParams));
      console.log('[TransactionWidget]   Detected from page text:', !((window as any).openai?.structuredContent?.transakParams) && !((window as any).openai?.toolOutput?.transakParams));
      console.log('='.repeat(80) + '\n');
      
      // Set structuredContent so Transak widget can pick it up if it loads
      const openai = (window as any).openai;
      if (openai && typeof openai.setWidgetState === 'function') {
        try {
          // Store transakParams in widget state
          openai.setWidgetState({
            transakParams,
            responseType: 'TRANSAK',
          });
          console.log('[TransactionWidget] ✅ Set transakParams in widget state');
        } catch (e) {
          console.warn('[TransactionWidget] Could not set widget state:', e);
        }
      }
    }
  }, [isTransakRequest, transakParams]);

  // If this is a Transak request, open Transak modal directly from this widget.
  useEffect(() => {
    if (!isTransakRequest || !transakParams) {
      return;
    }

    const resolveWalletAddress = (): string | null => {
      const targetNetwork = (transakParams.network || '').toLowerCase();
      if (wallets && wallets.length > 0) {
        const wallet = wallets.find((w: any) => {
          const walletNetwork = w.network?.toLowerCase() || '';
          if (targetNetwork === 'solana') {
            return walletNetwork.includes('solana');
          }
          return walletNetwork.includes('eip155') || walletNetwork === targetNetwork;
        });
        return wallet?.address || wallets[0]?.address || null;
      }
      return null;
    };

    const walletAddress = transakParams.walletAddress || resolveWalletAddress();
    const isBuy = transakParams.isBuy !== undefined ? !!transakParams.isBuy : true;

    if (isBuy && !walletAddress) {
      setTransakError('Wallet address is required for buying. Please connect your wallet first.');
      return;
    }

    // Cleanup any existing instance before re-initializing.
    if (transakInstanceRef.current) {
      try {
        transakInstanceRef.current.close();
      } catch (e) {
        console.warn('[TransactionWidget] Error closing existing Transak instance:', e);
      }
      transakInstanceRef.current = null;
    }

    setTransakInitializing(true);
    setTransakError(null);

    const apiKey = (window as any).TRANSAK_API_KEY || 'b9704b22-eb27-4c3c-a209-19fc71470cb0';
    const environment = (window as any).TRANSAK_ENVIRONMENT || 'STAGING';
    const baseUrl = environment === 'PRODUCTION'
      ? 'https://global.transak.com'
      : 'https://global-stg.transak.com';

    const networkMap: Record<string, string> = {
      ethereum: 'ethereum',
      polygon: 'polygon',
      arbitrum: 'arbitrum',
      optimism: 'optimism',
      base: 'base',
      solana: 'solana',
      bsc: 'bsc',
    };

    const transakNetwork = transakParams.network
      ? networkMap[String(transakParams.network).toLowerCase()] || 'ethereum'
      : 'ethereum';

    const urlParams = new URLSearchParams();
    urlParams.set('apiKey', apiKey);
    urlParams.set('exchangeScreenTitle', isBuy ? 'Buy Crypto with Bloqz' : 'Sell Crypto with Bloqz');
    urlParams.set('hideMenu', 'true');
    urlParams.set('productsAvailed', isBuy ? 'BUY' : 'SELL');
    urlParams.set('partnerOrderId', `BLOQZ-CHATGPT-${Date.now()}`);
    urlParams.set('themeColor', 'a259ff');
    urlParams.set('colorMode', 'DARK');
    urlParams.set('widgetHeight', '625px');
    urlParams.set('widgetWidth', '100%');
    urlParams.set('network', transakNetwork);

    if (isBuy) {
      if (walletAddress) {
        urlParams.set('walletAddress', walletAddress);
      }
      urlParams.set('defaultCryptoCurrency', transakParams.defaultCryptoCurrency || 'ETH');
      urlParams.set('defaultFiatCurrency', transakParams.defaultFiatCurrency || 'USD');
      if (transakParams.defaultFiatAmount) {
        urlParams.set('defaultFiatAmount', String(transakParams.defaultFiatAmount));
      }
    } else {
      urlParams.set('cryptoCurrencyCode', transakParams.defaultCryptoCurrency || 'ETH');
      urlParams.set('fiatCurrency', transakParams.defaultFiatCurrency || 'USD');
      if (transakParams.defaultCryptoAmount) {
        urlParams.set('defaultCryptoAmount', String(transakParams.defaultCryptoAmount));
      }
      if (urlParams.has('walletAddress')) {
        urlParams.delete('walletAddress');
      }
    }

    const widgetUrl = `${baseUrl}?${urlParams.toString()}`;
    const transakConfig: TransakConfig = { widgetUrl };

    try {
      const transak = new Transak(transakConfig);
      transakInstanceRef.current = transak;

      Transak.on(Transak.EVENTS.TRANSAK_WIDGET_CLOSE_REQUEST, () => {
        console.log('[TransactionWidget] Transak close requested');
      });

      Transak.on(Transak.EVENTS.TRANSAK_WIDGET_CLOSE, () => {
        console.log('[TransactionWidget] Transak closed');
      });

      Transak.on(Transak.EVENTS.TRANSAK_ORDER_FAILED, () => {
        setTransakError('Order failed. Please try again.');
      });

      transak.init();
      setTransakInitializing(false);
    } catch (err: any) {
      console.error('[TransactionWidget] Error initializing Transak:', err);
      setTransakError(err?.message || 'Failed to initialize Transak widget');
      setTransakInitializing(false);
    }

    return () => {
      if (transakInstanceRef.current) {
        try {
          transakInstanceRef.current.close();
        } catch (e) {
          console.warn('[TransactionWidget] Error closing Transak widget:', e);
        }
        transakInstanceRef.current = null;
      }
    };
  }, [isTransakRequest, transakParams, wallets]);

  if (isTransakRequest && transakParams) {
    if (transakError) {
      return (
        <div style={{
          padding: '24px',
          fontFamily: 'system-ui, sans-serif',
          background: 'linear-gradient(135deg, #0b0f19 0%, #18122B 100%)',
          borderRadius: '12px',
          color: 'white',
          textAlign: 'center',
          minHeight: '240px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
        }}>
          <p style={{ margin: 0, fontSize: '14px', opacity: 0.9 }}>{transakError}</p>
        </div>
      );
    }

    return (
      <div style={{
        padding: '24px',
        fontFamily: 'system-ui, sans-serif',
        background: 'linear-gradient(135deg, #0b0f19 0%, #18122B 100%)',
        borderRadius: '12px',
        color: 'white',
        textAlign: 'center',
        minHeight: '720px',
        height: '720px',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
      }}>
        <p style={{ margin: 0, fontSize: '14px', opacity: 0.9 }}>
          {transakInitializing ? 'Opening Transak…' : 'Transak is open in a modal.'}
        </p>
      </div>
    );
  }

  if (needsAuth) {
    return (
      <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ 
          background: '#fff3cd', 
          borderRadius: '12px', 
          padding: '16px',
          border: '1px solid #ffc107'
        }}>
          <p style={{ margin: 0, color: '#856404', fontSize: '14px' }}>
            Please connect your wallet first to view and execute transactions.
          </p>
        </div>
      </div>
    );
  }

  if (!transaction && !isTransakRequest) {
    if (explanation) {
      const isError = isErrorMessage(explanation);
      return (
        <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
          <div style={{
            background: 'linear-gradient(135deg, #0b0f19 0%, #18122B 100%)',
            borderRadius: '16px',
            padding: '18px',
            border: '1px solid rgba(255,255,255,0.08)',
            boxShadow: '0 10px 30px rgba(0,0,0,0.25)',
            color: 'white',
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              marginBottom: '10px',
            }}>
              <div style={{
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: isError ? 'rgba(255, 107, 107, 0.15)' : 'rgba(100, 210, 255, 0.15)',
                color: isError ? '#ff6b6b' : '#64d2ff',
                fontWeight: 700,
                fontSize: '14px',
              }}>
                {isError ? '!' : 'i'}
              </div>
              <div style={{ fontSize: '14px', fontWeight: 600 }}>
                {isError ? 'Action required' : 'Transaction update'}
              </div>
            </div>
            <div style={{ fontSize: '14px', lineHeight: 1.4, color: 'rgba(255,255,255,0.9)' }}>
              {explanation}
            </div>
          </div>
        </div>
      );
    }
    // Don't render anything until backend data is available.
    return null;
  }

  // Type guard: ensure transaction is not null before rendering
  if (!transaction) {
    return null;
  }

  const normalizedTransaction = normalizeTransaction(transaction);

  return (
    <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
      <div style={{
        background: 'linear-gradient(135deg, #0b0f19 0%, #1b1433 55%, #0b0f19 100%)',
        borderRadius: '18px',
        padding: '20px',
        border: '1px solid rgba(162, 89, 255, 0.25)',
        boxShadow: '0 18px 40px rgba(10, 10, 20, 0.45)',
        color: 'white',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div style={{ fontSize: '12px', letterSpacing: '0.12em', color: 'rgba(255,255,255,0.55)' }}>
              TRANSACTION PREVIEW
            </div>
            <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 700 }}>
              Review & Confirm
            </h3>
          </div>
          <div style={{
            padding: '6px 10px',
            borderRadius: '999px',
            fontSize: '11px',
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
            background: 'rgba(162, 89, 255, 0.2)',
            color: '#d4b6ff',
            border: '1px solid rgba(162, 89, 255, 0.45)',
          }}>
            BLOQZ
          </div>
        </div>
        
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          padding: '14px',
          borderRadius: '14px',
          background: 'rgba(8, 12, 24, 0.6)',
          border: '1px solid rgba(255,255,255,0.08)',
        }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {normalizedTransaction.type && (
              <span style={{
                padding: '6px 10px',
                borderRadius: '999px',
                fontSize: '12px',
                background: 'rgba(100, 210, 255, 0.18)',
                color: '#7fd7ff',
                border: '1px solid rgba(100, 210, 255, 0.35)',
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
              }}>
                {normalizedTransaction.type}
              </span>
            )}
            {normalizedTransaction.network && (
              <span style={{
                padding: '6px 10px',
                borderRadius: '999px',
                fontSize: '12px',
                background: 'rgba(162, 89, 255, 0.18)',
                color: '#caa6ff',
                border: '1px solid rgba(162, 89, 255, 0.35)',
                textTransform: 'capitalize',
              }}>
                {normalizedTransaction.network}
              </span>
            )}
            {normalizedTransaction.token && (
              <span style={{
                padding: '6px 10px',
                borderRadius: '999px',
                fontSize: '12px',
                background: 'rgba(255, 184, 77, 0.16)',
                color: '#ffd79a',
                border: '1px solid rgba(255, 184, 77, 0.35)',
              }}>
                {normalizedTransaction.token.symbol || normalizedTransaction.token.name}
              </span>
            )}
          </div>

          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '12px',
          }}>
            {normalizedTransaction.amount && (
              <div style={{ padding: '10px', borderRadius: '10px', background: 'rgba(255,255,255,0.04)' }}>
                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.55)', marginBottom: '4px' }}>Amount</div>
                <div style={{ fontSize: '16px', fontWeight: 700 }}>{normalizedTransaction.amount}</div>
              </div>
            )}
            {normalizedTransaction.from && (
              <div style={{ padding: '10px', borderRadius: '10px', background: 'rgba(255,255,255,0.04)' }}>
                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.55)', marginBottom: '4px' }}>From</div>
                <div style={{ fontFamily: 'monospace', fontSize: '12px', color: 'rgba(255,255,255,0.85)' }}>
                  {normalizedTransaction.from.slice(0, 6)}...{normalizedTransaction.from.slice(-4)}
                </div>
              </div>
            )}
            {normalizedTransaction.to && (
              <div style={{ padding: '10px', borderRadius: '10px', background: 'rgba(255,255,255,0.04)' }}>
                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.55)', marginBottom: '4px' }}>To</div>
                <div style={{ fontFamily: 'monospace', fontSize: '12px', color: 'rgba(255,255,255,0.85)' }}>
                  {normalizedTransaction.to.slice(0, 6)}...{normalizedTransaction.to.slice(-4)}
                </div>
              </div>
            )}
            {normalizedTransaction.gasEstimate && (
              <div style={{ padding: '10px', borderRadius: '10px', background: 'rgba(255,255,255,0.04)' }}>
                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.55)', marginBottom: '4px' }}>Gas Estimate</div>
                <div style={{ fontSize: '14px', fontWeight: 600 }}>{normalizedTransaction.gasEstimate}</div>
              </div>
            )}
          </div>
        </div>
        
        {explanation && (
          <div style={{
            marginTop: '14px',
            padding: '12px 14px',
            borderRadius: '12px',
            background: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.12)'
          }}>
            <p style={{ margin: 0, fontSize: '14px', color: 'rgba(255,255,255,0.85)' }}>{explanation}</p>
          </div>
        )}

        <div style={{
          display: 'flex',
          gap: '10px',
          marginTop: '16px',
          alignItems: 'center',
        }}>
          <button
            onClick={() => {
              confirmTransaction(normalizedTransaction);
            }}
            style={{
              flex: 1,
              padding: '12px 16px',
              borderRadius: '12px',
              border: 'none',
              background: 'linear-gradient(135deg, #a259ff 0%, #6f5bff 100%)',
              color: 'white',
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: '0 10px 20px rgba(111, 91, 255, 0.35)',
            }}
            disabled={isConfirming}
          >
            {isConfirming ? 'Processing…' : 'Confirm & Sign'}
          </button>
          <button
            onClick={() => {
              emitTransactionAction('cancel', normalizedTransaction);
              setActionStatus('⚠️ Transaction cancelled. No on-chain action will be taken.');
              setActionError(null);
            }}
            style={{
              flex: 1,
              padding: '12px 16px',
              borderRadius: '12px',
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.06)',
              color: 'rgba(255,255,255,0.85)',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
        </div>
        {actionStatus && (
          <div style={{
            marginTop: '12px',
            padding: '10px 12px',
            borderRadius: '10px',
            background: 'rgba(255,255,255,0.06)',
            border: '1px solid rgba(255,255,255,0.12)',
            fontSize: '12px',
            color: 'rgba(255,255,255,0.85)',
          }}>
            {actionStatus}
          </div>
        )}
        {actionError && (
          <div style={{
            marginTop: '10px',
            padding: '10px 12px',
            borderRadius: '10px',
            background: 'rgba(255, 107, 107, 0.12)',
            border: '1px solid rgba(255, 107, 107, 0.3)',
            fontSize: '12px',
            color: '#ffb3b3',
          }}>
            {actionError}
          </div>
        )}
      </div>
    </div>
  );
}

// Wrap with PrivyProvider
function TransactionWidgetWrapper() {
  const PRIVY_APP_ID = (window as any).PRIVY_APP_ID || '';
  
  if (!PRIVY_APP_ID) {
    return (
      <div style={{ padding: '16px' }}>
        <p style={{ color: '#c33' }}>Privy not configured</p>
      </div>
    );
  }

  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        appearance: { theme: 'dark', accentColor: '#a259ff' },
        embeddedWallets: {
          ethereum: { createOnLogin: 'users-without-wallets' },
          solana: { createOnLogin: 'users-without-wallets' },
        },
        defaultChain: base,
        supportedChains: [base, polygon, arbitrum, optimism, mainnet],
      }}
    >
      <TransactionWidget />
    </PrivyProvider>
  );
}

// Mount the widget
const rootElement = document.getElementById('root');
if (rootElement) {
  const root = createRoot(rootElement);
  root.render(<TransactionWidgetWrapper />);
}

export default TransactionWidget;

