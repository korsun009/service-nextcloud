<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Files\Controller;

use DomainException;
use InvalidArgumentException;
use OCA\Files\BackgroundJob\FileOperationWakeJob;
use OCA\Files\Service\FileOperationClientProtocol;
use OCA\Files\Service\FileOperationExecutionSettings;
use OCA\Files\Service\FileOperationExecutor;
use OCA\Files\Service\FileOperationIdentity;
use OCA\Files\Service\FileOperationQueue;
use OCA\Files\Service\FileOperationRequiresClientSession;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\OpenAPI;
use OCP\AppFramework\Http\Attribute\Route;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\OCSController;
use OCP\BackgroundJob\IJobList;
use OCP\Files\IRootFolder;
use OCP\IRequest;
use OCP\IURLGenerator;
use OCP\IUserSession;
use OCP\Lockdown\ILockdownManager;
use OCP\Server;
use Psr\Log\LoggerInterface;
use Throwable;

class FileOperationBatchController extends OCSController {
	public function __construct(
		string $appName,
		IRequest $request,
		private IUserSession $session,
		private FileOperationExecutionSettings $settings,
		private FileOperationQueue $queue,
		private IJobList $jobs,
		private FileOperationExecutor $executor,
		private ILockdownManager $lockdown,
		private LoggerInterface $logger,
	) {
		parent::__construct($appName, $request);
	}

	#[NoAdminRequired]
	#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
	#[Route(type: Route::TYPE_API, verb: 'POST', url: '/api/v1/operation-batches')]
	#[UserRateLimit(limit: 60, period: 60)]
	public function submit(string $requestId, string $operation, array $entries): DataResponse {
		$owner = $this->session->getUser()?->getUID();
		if ($owner === null) {
			return new DataResponse(['code' => 'authentication_required'], Http::STATUS_UNAUTHORIZED);
		}
		if (!$this->lockdown->canAccessFilesystem()) {
			return new DataResponse(['code' => 'operation_forbidden'], Http::STATUS_FORBIDDEN);
		}
		if (str_starts_with($requestId, 'dav:') || preg_match('/\A[a-zA-Z0-9_.:-]{1,64}\z/', $requestId) !== 1
			|| !in_array($operation, ['move', 'copy', 'delete'], true)
			|| !array_is_list($entries) || $entries === [] || count($entries) > 500) {
			return new DataResponse(['code' => 'invalid_operation_batch'], Http::STATUS_BAD_REQUEST);
		}
		$payload = json_encode([$operation, $entries]);
		if ($payload === false || strlen($payload) > 1024 * 1024) {
			return new DataResponse(['code' => 'invalid_operation_batch'], Http::STATUS_BAD_REQUEST);
		}
		$hash = hash('sha256', $payload);

		$existing = $this->queue->findRequest($owner, $requestId);
		if ($existing !== null) {
			if (!hash_equals($existing['payload_hash'], $hash)) {
				return new DataResponse(['code' => 'request_id_conflict'], Http::STATUS_CONFLICT);
			}
			return $this->accepted($owner, $existing['id']);
		}
		if (!$this->settings->isServerMode()) {
			return new DataResponse(['code' => 'client_mode'], Http::STATUS_CONFLICT);
		}

		$validated = [];
		$sessionOrdinals = [];
		foreach ($entries as $ordinal => $entry) {
			if (!is_array($entry)) {
				return new DataResponse(['code' => 'invalid_operation_entry', 'ordinal' => $ordinal], Http::STATUS_BAD_REQUEST);
			}
			try {
				$validated[] = $this->executor->validate($owner, $operation, $entry);
			} catch (FileOperationRequiresClientSession) {
				$sessionOrdinals[] = $ordinal;
			} catch (InvalidArgumentException $error) {
				return new DataResponse(['code' => 'invalid_operation_entry', 'ordinal' => $ordinal], Http::STATUS_BAD_REQUEST);
			}
		}

		if ($sessionOrdinals !== []) {
			return new DataResponse([
				'code' => 'requires_client_session',
				'ordinal' => $sessionOrdinals[0],
				'ordinals' => $sessionOrdinals,
			], Http::STATUS_CONFLICT);
		}

		try {
			$id = $this->queue->enqueue($owner, $requestId, $operation, $hash, $validated, compactReceipt: FileOperationClientProtocol::requestsCompactReceipt($this->request));
		} catch (DomainException $error) {
			return new DataResponse(['code' => 'request_id_conflict'], Http::STATUS_CONFLICT);
		}

		$response = $this->accepted($owner, $id);
		try {
			if (($response->getData()['status'] ?? null) !== 'completed') {
				$this->jobs->add(FileOperationWakeJob::class, ['id' => $id]);
			}
		} catch (Throwable $error) {
			// The periodic job can pick up an accepted batch if the wake-up fails.
			$this->logger->error('Could not notify the file-operation worker', ['batchId' => $id, 'exception' => $error]);
		}
		return $response;
	}

	private function accepted(string $owner, string $id): DataResponse {
		$batch = $this->queue->get($owner, $id);
		if ($batch === null) {
			return new DataResponse(['code' => 'accepted_batch_unavailable', 'id' => $id], Http::STATUS_SERVICE_UNAVAILABLE);
		}
		return new DataResponse($batch, Http::STATUS_ACCEPTED);
	}

	#[NoAdminRequired]
	#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
	#[Route(type: Route::TYPE_API, verb: 'GET', url: '/api/v1/operation-batches')]
	public function list(): DataResponse {
		$owner = $this->session->getUser()?->getUID();
		if ($owner === null) {
			return new DataResponse(['code' => 'authentication_required'], Http::STATUS_UNAUTHORIZED);
		}
		if (!$this->lockdown->canAccessFilesystem()) {
			return new DataResponse(['code' => 'operation_forbidden'], Http::STATUS_FORBIDDEN);
		}
		return new DataResponse(['batches' => $this->queue->listRecent($owner)]);
	}

	#[NoAdminRequired]
	#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
	#[Route(type: Route::TYPE_API, verb: 'GET', url: '/api/v1/operation-batches/active')]
	public function active(): DataResponse {
		$owner = $this->session->getUser()?->getUID();
		if ($owner === null || !$this->lockdown->canAccessFilesystem()) {
			return new DataResponse(['code' => 'operation_forbidden'], Http::STATUS_FORBIDDEN);
		}
		return new DataResponse(['batches' => $this->queue->listActive($owner)]);
	}

	#[NoAdminRequired]
	#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
	#[Route(type: Route::TYPE_API, verb: 'POST', url: '/api/v1/operation-batches/busy')]
	#[UserRateLimit(limit: 180, period: 60)]
	public function busy(array $entries): DataResponse {
		$owner = $this->session->getUser()?->getUID();
		if ($owner === null || !$this->lockdown->canAccessFilesystem()) {
			return new DataResponse(['code' => 'operation_forbidden'], Http::STATUS_FORBIDDEN);
		}
		if (!array_is_list($entries) || count($entries) > 100) {
			return new DataResponse(['code' => 'invalid_operation_batch'], Http::STATUS_BAD_REQUEST);
		}
		if ($entries === []) {
			return new DataResponse(['busy' => []]);
		}
		$busy = $this->queue->busy(static function () use ($owner, $entries): array {
			$root = Server::get(IRootFolder::class)->getUserFolder($owner);
			$webroot = Server::get(IURLGenerator::class)->getWebroot();
			$prefix = $webroot . '/remote.php/dav/files/' . rawurlencode($owner) . '/';
			$identity = Server::get(FileOperationIdentity::class);
			return $identity->fromSources($root, $prefix, $entries)
				+ $identity->fromTrashSources($owner, $webroot, $entries);
		});
		return new DataResponse(['busy' => $busy]);
	}

	#[NoAdminRequired]
	#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
	#[Route(type: Route::TYPE_API, verb: 'GET', url: '/api/v1/operation-batches/request/{requestId}')]
	public function showDavRequest(string $requestId): DataResponse {
		return $this->lookupRequest($requestId, 'dav:');
	}

	#[NoAdminRequired]
	#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
	#[Route(type: Route::TYPE_API, verb: 'GET', url: '/api/v1/operation-batches/client-request/{requestId}')]
	public function showClientRequest(string $requestId): DataResponse {
		$response = $this->lookupRequest($requestId, '');
		if ($response->getStatus() !== Http::STATUS_FORBIDDEN && FileOperationClientProtocol::requestsCompactReceipt($this->request)) {
			$response->addHeader(FileOperationClientProtocol::RECEIPT_HEADER, FileOperationClientProtocol::COMPACT_RECEIPT);
			$response->addHeader('Cache-Control', 'private, no-store');
		}
		return $response;
	}

	private function lookupRequest(string $requestId, string $namespace): DataResponse {
		$owner = $this->session->getUser()?->getUID();
		if ($owner === null || !$this->lockdown->canAccessFilesystem()) {
			return new DataResponse(['code' => 'operation_forbidden'], Http::STATUS_FORBIDDEN);
		}
		$request = preg_match('/\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z/i', $requestId) === 1
			? $this->queue->findRequest($owner, $namespace . strtolower($requestId))
			: null;
		return $request === null
			? new DataResponse(['code' => 'operation_batch_not_found'], Http::STATUS_NOT_FOUND)
			: $this->show($request['id']);
	}

	#[NoAdminRequired]
	#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
	#[Route(type: Route::TYPE_API, verb: 'GET', url: '/api/v1/operation-batches/{id}')]
	public function show(string $id): DataResponse {
		$owner = $this->session->getUser()?->getUID();
		if ($owner === null) {
			return new DataResponse(['code' => 'authentication_required'], Http::STATUS_UNAUTHORIZED);
		}
		if (!$this->lockdown->canAccessFilesystem()) {
			return new DataResponse(['code' => 'operation_forbidden'], Http::STATUS_FORBIDDEN);
		}
		$batch = preg_match('/\A[a-f0-9]{32}\z/', $id) === 1 ? $this->queue->get($owner, $id) : null;
		return $batch === null
			? new DataResponse(['code' => 'operation_batch_not_found'], Http::STATUS_NOT_FOUND)
			: new DataResponse($batch);
	}
}
