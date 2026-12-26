/**
 * TelePort Hardening Test Suite Orchestrator.
 *
 * Split into modular suites under `scripts/hardening/` for maintainability & AI efficiency.
 */
import { testCrossChunkAes256CtrTs, testServiceWorkerCrossChunkAndSafari206Probe, testEncryptedCustomTgApiCredentialsVaultAndMigration, testOpaqueTeleportV1SourceIdDerivation, testWorkflowSecretGuardUsesDashEAndWorkerModules, testWorkerAtomicCatalogBatchAndUserStateOcc, testWorkerPairingKeyRotationAndChunkDeliveryRaces, testWebAndAndroidClientSyncConcurrency } from './hardening/01-crypto-sw-vault';
import { testPhase1AuthAndSessionHardening } from './hardening/02-phase1-auth-session';
import { testPhase2ZeroKnowledgeCryptoAndPairingHardening, testPhase3WorkerD1OccAndBotBridgeHardening } from './hardening/03-phase2-3-crypto-worker';
import { testPhase4WebTmaSwAndStudioUiHardening, testPhase5AndroidFireTvTdlibAndMedia3Hardening, testPhase6CiCdSecretGuardsAndBuildHardening, testRound22ContractAndMemoryHardening, testRound23DeepHardening } from './hardening/04-phase4-6-rounds22-23';
import { testRound24DeepHardening, testRound25DeepHardening, testRound26DeepHardening, testRound27TmaIosErrorAndSecurityHardening, testItem4TmaApiErrorPropagationHardening, testItem6TeleportCryptoZeroingHygiene, testItem7CryptoV2AndRecoveryZeroingHygiene } from './hardening/05-rounds24-27-items4-7';
import { testItem8AndroidPreNtpCascadeAndBridgeHardening, testItem9WorkerBotFailoverAndBestEffortLogging, testItem10PreTryKeyWindowHardening, testItem11ServerSwitchTofuAndCheckpointPreNtpHardening, testItem12GitleaksEntropyCleanliness, testItem13BrowserSyncCursorGuardAndAutoResync, testItem14VipStreamsZeroKnowledgeAndFallbackHardening, testItem15UnpairedBrowserOnboardingAndCallSuppression, testItem16CalmStartupAndSettingsAmpelUx, testItem17ZeroLeakLocalCatalogSearchAndFts5Hardening } from './hardening/06-items8-17';
import { testItem18OnboardingBootstrapErrorsAndContextAssistant, testItem19BootstrapRebindTofuByoRegressions, testItem20LongTermStabilityFskEpochLruDedup, testItem21LogoutAndFullSessionResetHardening } from './hardening/07-items18-21';
import { testItem22AutoPskBindingAndNoPskSelfHeal, testItem23CatalogKeyVipAutomaticGrantAndRevocation, testItem24K3OnboardingR2TurboAndRecoveryHardening } from './hardening/08-items22-24';
import { testItem25K4R2SnapshotExporterAndVipCockpitHardening, testItem26K6ChaosRecoveryCrossLangAndSecurityAudit, testItem27Paket4ClientKeyringSyncVaultAndSwHardening, testItem28Paket5AndroidFireTvHardening, testItem29TmaBatchXssLogoutSecretHygieneHardening } from './hardening/09-items25-28';

async function main(): Promise<void> {
  await testCrossChunkAes256CtrTs();
  await testServiceWorkerCrossChunkAndSafari206Probe();
  await testEncryptedCustomTgApiCredentialsVaultAndMigration();
  await testOpaqueTeleportV1SourceIdDerivation();
  testWorkflowSecretGuardUsesDashEAndWorkerModules();
  testWorkerAtomicCatalogBatchAndUserStateOcc();
  testWorkerPairingKeyRotationAndChunkDeliveryRaces();
  testWebAndAndroidClientSyncConcurrency();
  await testPhase1AuthAndSessionHardening();
  await testPhase2ZeroKnowledgeCryptoAndPairingHardening();
  await testPhase3WorkerD1OccAndBotBridgeHardening();
  await testPhase4WebTmaSwAndStudioUiHardening();
  await testPhase5AndroidFireTvTdlibAndMedia3Hardening();
  await testPhase6CiCdSecretGuardsAndBuildHardening();
  await testRound22ContractAndMemoryHardening();
  await testRound23DeepHardening();
  await testRound24DeepHardening();
  await testRound25DeepHardening();
  await testRound26DeepHardening();
  await testRound27TmaIosErrorAndSecurityHardening();
  await testItem4TmaApiErrorPropagationHardening();
  await testItem6TeleportCryptoZeroingHygiene();
  await testItem7CryptoV2AndRecoveryZeroingHygiene();
  testItem8AndroidPreNtpCascadeAndBridgeHardening();
  await testItem9WorkerBotFailoverAndBestEffortLogging();
  await testItem10PreTryKeyWindowHardening();
  testItem11ServerSwitchTofuAndCheckpointPreNtpHardening();
  testItem12GitleaksEntropyCleanliness();
  await testItem13BrowserSyncCursorGuardAndAutoResync();
  await testItem14VipStreamsZeroKnowledgeAndFallbackHardening();
  await testItem15UnpairedBrowserOnboardingAndCallSuppression();
  await testItem16CalmStartupAndSettingsAmpelUx();
  await testItem17ZeroLeakLocalCatalogSearchAndFts5Hardening();
  await testItem18OnboardingBootstrapErrorsAndContextAssistant();
  await testItem19BootstrapRebindTofuByoRegressions();
  await testItem20LongTermStabilityFskEpochLruDedup();
  await testItem21LogoutAndFullSessionResetHardening();
  await testItem22AutoPskBindingAndNoPskSelfHeal();
  await testItem23CatalogKeyVipAutomaticGrantAndRevocation();
  await testItem24K3OnboardingR2TurboAndRecoveryHardening();
  await testItem25K4R2SnapshotExporterAndVipCockpitHardening();
  await testItem26K6ChaosRecoveryCrossLangAndSecurityAudit();
  await testItem27Paket4ClientKeyringSyncVaultAndSwHardening();
  testItem28Paket5AndroidFireTvHardening();
  await testItem29TmaBatchXssLogoutSecretHygieneHardening();
  console.log('ALL TELEPORT HARDENING TS TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
