<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Files\Tests\Service;

use OCA\Files\BackgroundJob\FileOperationWakeJob;
use OCA\Files\Controller\FileOperationBatchController;
use OCA\Files\Service\FileOperationExecutionSettings;
use OCA\Files\Service\FileOperationExecutor;
use OCA\Files\Service\FileOperationQueue;
use OCA\Files\Service\FileOperationRequiresClientSession;
use OCP\BackgroundJob\IJobList;
use OCP\IRequest;
use OCP\IUser;
use OCP\IUserSession;
use OCP\Lockdown\ILockdownManager;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

class FileOperationBatchControllerTest extends TestCase {
	private const SOURCE = 'files/owner/a.txt';

	private function controller(
		FileOperationQueue $queue,
		FileOperationExecutor $executor,
		IJobList $jobs,
		bool $enabled,
		bool $filesystemAllowed = true,
	): FileOperationBatchController {
		$user = $this->createStub(IUser::class);
		$user->method('getUID')->willReturn('owner');
		$session = $this->createStub(IUserSession::class);
		$session->method('getUser')->willReturn($user);
		$settings = $this->createStub(FileOperationExecutionSettings::class);
		$settings->method('isServerMode')->willReturn($enabled);
		$lockdown = $this->createStub(ILockdownManager::class);
		$lockdown->method('canAccessFilesystem')->willReturn($filesystemAllowed);
		return new FileOperationBatchController('files', $this->createStub(IRequest::class), $session, $settings, $queue, $jobs, $executor, $lockdown, new NullLogger());
	}

	public function testClientReceiptUsesPrivateOwnerAndUuid(): void {
		$request = 'a0f12345-1234-1234-1234-123456789abc';
		$batch = str_repeat('a', 32);
		$queue = $this->createMock(FileOperationQueue::class);
		$queue->expects(self::once())->method('findRequest')->with('owner', $request)->willReturn(['id' => $batch]);
		$queue->expects(self::once())->method('get')->with('owner', $batch)->willReturn(['id' => $batch]);
		$controller = $this->controller($queue, $this->createStub(FileOperationExecutor::class), $this->createStub(IJobList::class), false);
		self::assertSame(404, $controller->showClientRequest('dav:' . $request)->getStatus());
		self::assertSame(['id' => $batch], $controller->showClientRequest($request)->getData());
	}

	public function testClientModeRejectsBeforeEnqueue(): void {
		$queue = $this->createMock(FileOperationQueue::class);
		$queue->expects($this->once())->method('findRequest')->with('owner', 'request-1')->willReturn(null);
		$queue->expects($this->never())->method('enqueue');
		$executor = $this->createMock(FileOperationExecutor::class);
		$executor->expects($this->never())->method('validate');
		$jobs = $this->createMock(IJobList::class);
		$jobs->expects($this->never())->method('add');

		$response = $this->controller($queue, $executor, $jobs, false)->submit('request-1', 'delete', [['source' => self::SOURCE]]);

		self::assertSame(409, $response->getStatus());
		self::assertSame('client_mode', $response->getData()['code']);
	}

	public function testReportsAllSessionOnlyOrdinalsBeforeEnqueue(): void {
		$queue = $this->createMock(FileOperationQueue::class);
		$queue->method('findRequest')->willReturn(null);
		$queue->expects($this->never())->method('enqueue');
		$executor = $this->createMock(FileOperationExecutor::class);
		$executor->expects($this->exactly(3))->method('validate')->willReturnCallback(
			static fn (string $owner, string $operation, array $entry) => $entry['source'] === self::SOURCE
				? $entry
				: throw new FileOperationRequiresClientSession(),
		);
		$jobs = $this->createMock(IJobList::class);
		$jobs->expects($this->never())->method('add');

		$response = $this->controller($queue, $executor, $jobs, true)->submit('request-1', 'delete', [
			['source' => self::SOURCE],
			['source' => 'files/owner/session-mount/b.txt'],
			['source' => 'files/owner/session-mount/c.txt'],
		]);

		self::assertSame(409, $response->getStatus());
		self::assertSame(['code' => 'requires_client_session', 'ordinal' => 1, 'ordinals' => [1, 2]], $response->getData());
	}

	public function testReplayStillReturnsAcceptedOperationWhenModeChanges(): void {
		$entries = [['source' => self::SOURCE]];
		$queue = $this->createMock(FileOperationQueue::class);
		$queue->method('findRequest')->willReturn([
			'id' => 'abc',
			'payload_hash' => hash('sha256', json_encode(['delete', $entries], JSON_THROW_ON_ERROR)),
		]);
		$queue->expects($this->once())->method('get')->with('owner', 'abc')->willReturn(['id' => 'abc', 'status' => 'queued']);
		$queue->expects($this->never())->method('enqueue');
		$executor = $this->createMock(FileOperationExecutor::class);
		$executor->expects($this->never())->method('validate');

		$response = $this->controller($queue, $executor, $this->createStub(IJobList::class), false)->submit('request-1', 'delete', $entries);

		self::assertSame(202, $response->getStatus());
		self::assertSame('abc', $response->getData()['id']);
	}

	public function testEnqueueSavesNormalizedResourceBeforeSendingWakeSignal(): void {
		$entries = [['source' => self::SOURCE]];
		$normalized = ['source' => self::SOURCE, 'fileId' => 45];
		$queue = $this->createMock(FileOperationQueue::class);
		$queue->method('findRequest')->willReturn(null);
		$queue->expects($this->once())->method('enqueue')->with('owner', 'request-2', 'delete', self::isString(), [$normalized])
			->willReturn('def');
		$queue->expects($this->once())->method('get')->with('owner', 'def')->willReturn(['id' => 'def']);
		$jobs = $this->createMock(IJobList::class);
		$jobs->expects($this->once())->method('add')->with(FileOperationWakeJob::class, ['id' => 'def']);
		$executor = $this->createMock(FileOperationExecutor::class);
		$executor->expects($this->once())->method('validate')->with('owner', 'delete', $entries[0])->willReturn($normalized);

		$response = $this->controller($queue, $executor, $jobs, true)->submit('request-2', 'delete', $entries);

		self::assertSame(202, $response->getStatus());
		self::assertSame('def', $response->getData()['id']);
	}

	public function testLimitedTokensCannotReadOrSubmitFileOperations(): void {
		$queue = $this->createMock(FileOperationQueue::class);
		$queue->expects($this->never())->method('get');
		$queue->expects($this->never())->method('listRecent');
		$queue->expects($this->never())->method('findRequest');
		$controller = $this->controller($queue, $this->createStub(FileOperationExecutor::class), $this->createStub(IJobList::class), true, false);

		self::assertSame(403, $controller->list()->getStatus());
		self::assertSame(403, $controller->show(str_repeat('a', 32))->getStatus());
		self::assertSame(403, $controller->submit('request-1', 'delete', [['source' => self::SOURCE]])->getStatus());
	}

	public function testReadIsScopedToAuthenticatedUser(): void {
		$queue = $this->createMock(FileOperationQueue::class);
		$queue->expects($this->once())->method('get')->with('owner', str_repeat('a', 32))->willReturn(null);

		$response = $this->controller($queue, $this->createStub(FileOperationExecutor::class), $this->createStub(IJobList::class), true)
			->show(str_repeat('a', 32));

		self::assertSame(404, $response->getStatus());
	}
}
