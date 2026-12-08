import React, { useEffect, useRef, useState } from "react";
import { WalletIcon } from "@heroicons/react/20/solid";
import {
  PassportLoadingVisual,
  passportWalletArtwork,
  WalletLinking,
  type LinkedWallet,
  type WalletLinkingStep,
  type WalletTypeOption,
} from "@human.tech/ui/passport";
import { useLinkedWallets } from "../../hooks/useLinkedWallets";
import { useMessage } from "../../hooks/useMessage";
import { useLinkedWalletScores } from "../../hooks/useLinkedWalletScores";
import { useWalletContribution } from "./walletContribution";
import {
  classifyLinkError,
  connectWalletToLink,
  disconnectWalletToLink,
  restoreActiveConnection,
  holdActiveConnection,
  LINK_LIMIT_MESSAGE,
  MAX_LINKED_WALLETS,
} from "../../utils/waapLinking";
import { setWalletLinkInProgress } from "../../utils/walletLinkingGuard";

// The SDK connects the wallet being linked through WalletConnect's own picker (browser extensions
// and mobile wallets), so the design-system picker offers a single entry into it.
const LINK_ANOTHER_WALLET: WalletTypeOption = {
  type: "walletconnect",
  icon: <WalletIcon width={18} height={18} />,
  tint: "sky",
  title: "Browser or mobile wallet",
  subtitle: "MetaMask, Rabby, WalletConnect and more",
};

// WaaP's link signature request lives 5 minutes (its nonce lifetime, internal-docs#3513). An answer
// after that is refused anyway, so stop waiting then instead of holding linking locked.
export const LINK_SIGNATURE_TIMEOUT_MS = 5 * 60 * 1000;

class LinkTimeoutError extends Error {
  constructor() {
    super("The wallet did not answer the link request in time");
    this.name = "LinkTimeoutError";
  }
}

const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new LinkTimeoutError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
};

// The animated glass loader the design system's Passport walkthrough uses for wait steps
// (PASSPORT_LOADING_MOTION in @human.tech/ui, not exported). Served from public/graphics.
const PASSPORT_LOADING_MOTION = "/graphics/passport-glass/humantech-loading-motion.webp";
const WAIT_LABELS = {
  connecting: "Connecting wallet",
  sign: "Waiting for wallet signature",
  pending: "Verifying wallet signature",
} as const;

// WaaP returns addresses only; each wallet's score, points and credentials come from the scorer
// (useLinkedWalletScores). "…" while they load and "-" if they couldn't be loaded, never a made-up 0.
const toLinkedWallet = (address: string, scores?: ReturnType<typeof useLinkedWalletScores>[number]): LinkedWallet => {
  const placeholder = scores?.isError ? "-" : "…";
  return {
    id: address.toLowerCase(),
    address,
    ecosystem: "ethereum",
    provider: "generic",
    score: scores?.data?.score ?? placeholder,
    points: scores?.data?.points ?? placeholder,
    creds: scores?.data?.creds ?? placeholder,
  };
};

export const PassportWalletLinking = ({
  accountIdentifier,
  onExit,
}: {
  accountIdentifier: string;
  onExit: () => void;
}) => {
  const { addresses, parked, error: loadError, isLoading, connectorUid, link, unlink, restore } = useLinkedWallets();
  // Active wallets first, then those parked after an unlink (restorable until their cooldown ends).
  const shownAddresses = [...addresses, ...parked.map((w) => w.address)];
  const scores = useLinkedWalletScores(shownAddresses);
  const contributionFor = useWalletContribution();
  const { failure } = useMessage();
  const atLinkLimit = addresses.length >= MAX_LINKED_WALLETS;
  const showLinkLimit = () => failure({ title: "Linked wallet limit reached", message: LINK_LIMIT_MESSAGE });
  // Controlled, so the component's demo timers never run a fake link.
  const [step, setStep] = useState<WalletLinkingStep>("management");
  const [pendingWallet, setPendingWallet] = useState<LinkedWallet>();
  // The link that is running, if any. A signature left unanswered never settles, so the link also
  // ends when the user leaves it, the screen closes or it times out; ending it frees the next link
  // and the account-switch guard (#4335). The id tells a late answer from the current attempt.
  const activeLink = useRef<{ id: number; end: () => Promise<void> } | null>(null);
  const linkAttempts = useRef(0);
  // The last link's cleanup. A new link waits for it, or that cleanup would end the new link's
  // WalletConnect session and lift its guard.
  const linkEnded = useRef<Promise<void>>(Promise.resolve());
  const endLink = async () => {
    const current = activeLink.current;
    if (!current) return;
    activeLink.current = null;
    linkEnded.current = current.end();
    await linkEnded.current;
  };
  useEffect(
    () => () => {
      void endLink();
    },
    []
  );
  const backToList = () => {
    void endLink();
    return step === "management" ? onExit() : setStep("management");
  };
  // Controlled, the design system answers the error screens' buttons with onClose ("Try a different
  // wallet" on error409; "Try again" and "Cancel" on errorGeneric), so they can't be told apart here.
  // The picker serves all of them: try again from there, or back out to the list. Telling Retry from
  // Cancel needs the design system to call onStepChange instead (review on #3959).
  const closeScreen = () => (step === "error409" || step === "errorGeneric" ? setStep("picker") : backToList());

  // A failed load leaves the list empty, and the design system's empty state reads "No linked
  // wallets yet". Say it failed instead, once per error.
  useEffect(() => {
    if (!loadError) return;
    console.error("Error loading linked wallets", loadError);
    failure({ title: "Couldn't load your linked wallets", message: "Refresh the page to try again." });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadError]);

  // The design system's wallet details screen offers Unlink even for a wallet in its cooldown, and a
  // second unlink would report "Cooldown started" again (#4292). Never send it to WaaP: throwing
  // shows the details screen's unlink error. Restore is the action for these wallets.
  const unlinkWallet = async (wallet: LinkedWallet) => {
    const inCooldown = parked.some((p) => p.address.toLowerCase() === wallet.address.toLowerCase());
    if (inCooldown) {
      throw new Error("This wallet is already being unlinked. Use Restore to keep it linked.");
    }
    await unlink(wallet.address);
  };

  // Restore a wallet parked by an unlink. WaaP refuses it when that would go over the active-wallet
  // limit (422, as for a sixth link) or when there's nothing left to restore.
  const restoreWallet = async (wallet: LinkedWallet) => {
    try {
      await restore(wallet.address);
    } catch (error) {
      console.error("Error restoring wallet", error);
      if (classifyLinkError(error) === "limit") {
        showLinkLimit();
      } else {
        failure({ title: "Couldn't restore this wallet", message: "Please try again." });
      }
    }
  };

  // connect the wallet → it signs the SIWE link message → WaaP records the link.
  const startLink = async () => {
    // A second click while a link runs would open a second connect window.
    if (activeLink.current) return;
    const id = ++linkAttempts.current;
    const isCurrent = () => activeLink.current?.id === id;
    // Claim the slot at once, so a second click can't start another link while this one waits.
    activeLink.current = { id, end: async () => {} };
    await linkEnded.current;
    if (!isCurrent()) return;
    // Connecting the wallet to link makes it wagmi's active connection for a moment; don't treat
    // that as an account switch (which logs the user out) until restoreActiveConnection undoes it.
    setWalletLinkInProgress(true);
    const releaseActiveConnection = connectorUid ? holdActiveConnection(connectorUid) : undefined;
    activeLink.current = {
      id,
      end: async () => {
        releaseActiveConnection?.();
        try {
          // Ending the WalletConnect session also drops a signature request still open in the wallet.
          await disconnectWalletToLink();
          if (connectorUid) await restoreActiveConnection(connectorUid);
        } catch (error) {
          console.error("Could not restore the WaaP connection after linking", error);
        } finally {
          // Always lift the guard, or the account-switch logout would stay off for the session.
          setWalletLinkInProgress(false);
        }
      },
    };
    setStep("connecting");
    try {
      const walletAddress = await connectWalletToLink();
      if (!isCurrent()) return;
      setPendingWallet(toLinkedWallet(walletAddress));
      setStep("sign");
      await withTimeout(link(walletAddress), LINK_SIGNATURE_TIMEOUT_MS);
      if (!isCurrent()) return;
      setStep("success");
    } catch (error) {
      // The user left this link, or another replaced it: its outcome no longer belongs on screen.
      if (!isCurrent()) return;
      console.error("Error linking wallet", error);
      const linkFailure = classifyLinkError(error);
      if (linkFailure === "limit") {
        // The design system has no limit screen; back to the list, with the reason.
        showLinkLimit();
        setStep("management");
      } else {
        setStep(linkFailure === "cancelled" ? "picker" : linkFailure === "conflict" ? "error409" : "errorGeneric");
      }
    } finally {
      if (isCurrent()) await endLink();
    }
  };

  // Until WaaP's list arrives, the design system would show its empty state, "No linked wallets yet",
  // and a user could link the same wallets again (#4304). It has no loading state, so wait here.
  if (isLoading && step === "management") {
    return <PassportLoadingVisual motionSrc={PASSPORT_LOADING_MOTION} label="Loading your linked wallets" />;
  }

  return (
    <WalletLinking
      {...passportWalletArtwork}
      brand="passport"
      disablePortal
      renderWaitVisual={(waitStep) => (
        <PassportLoadingVisual motionSrc={PASSPORT_LOADING_MOTION} label={WAIT_LABELS[waitStep]} />
      )}
      accountIdentifier={accountIdentifier}
      wallets={[
        ...addresses.map((address, i) => toLinkedWallet(address, scores[i])),
        // Parked after an unlink: shown with the date WaaP removes them ("Relink {date}") and Restore.
        ...parked.map(({ address, unlinkAt }, i) => ({
          ...toLinkedWallet(address, scores[addresses.length + i]),
          status: "cooldown" as const,
          cooldownEndsAt: unlinkAt,
        })),
      ]}
      enableCooldown
      // At the limit the design system disables "Link a New Wallet" and says why. Wallets in
      // cooldown don't count. The onStepChange guard below stays as a backstop.
      maxWallets={MAX_LINKED_WALLETS}
      onRestore={restoreWallet}
      contributionsFor={(wallet) =>
        contributionFor(scores.find((s) => s.address.toLowerCase() === wallet.id)?.data?.stamps)
      }
      walletTypes={[LINK_ANOTHER_WALLET]}
      pendingWallet={pendingWallet}
      step={step}
      onStepChange={(next) => {
        // At the cap, don't send the user through connect and sign only for WaaP to refuse (as the
        // WaaP app does): "Link a New Wallet" opens intro, "Link another wallet" opens the picker.
        if (atLinkLimit && (next === "intro" || next === "picker")) {
          showLinkLimit();
          setStep("management");
          return;
        }
        setStep(next);
      }}
      onConnect={startLink}
      onUnlink={unlinkWallet}
      onClose={closeScreen}
      onDone={backToList}
    />
  );
};
