<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Files\Service;

use DomainException;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\DB\Exception;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;
use Throwable;

class FileOperationQueue {
	private const BATCHES = 'files_op_batches';
	private const ITEMS = 'files_op_items';
	public const TERMINAL_RESULT = ['succeeded', 'failed', 'conflict', 'uncertain', 'skipped'];

	public function __construct(
		private IDBConnection $db,
		private ITimeFactory $time,
	) {
	}

	public function findRequest(string $owner, string $requestId, bool $public = false): ?array {
		$qb = $this->db->getQueryBuilder();
		$qb->select('id', 'payload_hash')->from(self::BATCHES)
			->where($this->eq($qb, 'owner', $owner))
			->andWhere($this->eq($qb, 'request_id', $requestId))
			->andWhere($this->publicScope($qb, $public));
		return $this->one($qb);
	}

	public function enqueue(string $owner, string $requestId, string $operation, string $payloadHash, array $entries, ?array $publicContext = null): string {
		$id = bin2hex(random_bytes(16));
		$now = $this->time->getTime();
		try {
			$this->transaction(function () use ($id, $owner, $requestId, $operation, $payloadHash, $entries, $now, $publicContext): void {
				$batch = [
					'id' => $id,
					'owner' => $owner,
					'request_id' => $requestId,
					'operation' => $operation,
					'payload_hash' => $payloadHash,
					'state' => 'queued',
					'entry_count' => count($entries),
					'created_at' => $now,
					'updated_at' => $now,
				];
				if ($publicContext !== null) {
					$batch['public_context'] = json_encode($publicContext, JSON_THROW_ON_ERROR);
				}
				$this->insert(self::BATCHES, $batch);
				foreach ($entries as $ordinal => $entry) {
					$this->insert(self::ITEMS, [
						'batch_id' => $id,
						'ordinal' => $ordinal,
						'payload' => json_encode($entry, JSON_THROW_ON_ERROR),
						'state' => 'queued',
					]);
				}
			});
		} catch (Exception $error) {
			if ($error->getReason() !== Exception::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
				throw $error;
			}
			$prior = $this->findRequest($owner, $requestId, $publicContext !== null);
			if ($prior === null) {
				throw $error;
			}
			if (!hash_equals($prior['payload_hash'], $payloadHash)) {
				throw new DomainException('request_id_conflict', previous: $error);
			}
			return $prior['id'];
		}
		return $id;
	}

	public function get(string $owner, string $id, bool $public = false): ?array {
		$qb = $this->db->getQueryBuilder();
		$qb->select('*')->from(self::BATCHES)
			->where($this->eq($qb, 'owner', $owner))
			->andWhere($this->eq($qb, 'id', $id))
			->andWhere($this->publicScope($qb, $public));
		$batch = $this->one($qb);
		if ($batch === null) {
			return null;
		}
		$items = $this->db->getQueryBuilder();
		$items->select('*')->from(self::ITEMS)->where($this->eq($items, 'batch_id', $id))->orderBy('ordinal', 'ASC');
		return $this->presentBatch($batch) + ['entries' => array_map($this->presentEntry(...), $this->all($items))];
	}

	public function listRecent(string $owner): array {
		$qb = $this->db->getQueryBuilder();
		$qb->select('*')->from(self::BATCHES)
			->where($this->eq($qb, 'owner', $owner))
			->andWhere($this->publicScope($qb, false))
			->orderBy('created_at', 'DESC')->addOrderBy('id', 'DESC')->setMaxResults(50);
		return array_map($this->presentBatch(...), $this->all($qb));
	}

	public function deleteForUser(string $owner): void {
		do {
			$batches = $this->db->getQueryBuilder();
			$batches->select('id')->from(self::BATCHES)->where($this->eq($batches, 'owner', $owner))
				->andWhere($this->publicScope($batches, false))
				->orderBy('id', 'ASC')->setMaxResults(200);
			$ids = array_column($this->all($batches), 'id');
			$this->deleteBatches($ids);
		} while ($ids !== []);
	}

	/**
	 * @return array{id: string, owner: string, operation: string, claim_token: string, public_context: ?string}|null
	 */
	public function claim(?string $id = null): ?array {
		$select = $this->db->getQueryBuilder();
		$select->select('id', 'owner', 'operation', 'public_context')->from(self::BATCHES)
			->where($this->eq($select, 'state', 'queued'))
			->orderBy('updated_at', 'ASC')->addOrderBy('id', 'ASC')->setMaxResults(1);
		if ($id !== null) {
			$select->andWhere($this->eq($select, 'id', $id));
		}
		$candidate = $this->one($select);
		if ($candidate === null) {
			return null;
		}

		$token = bin2hex(random_bytes(16));
		$update = $this->db->getQueryBuilder();
		$update->update(self::BATCHES)
			->set('state', $update->createNamedParameter('running'))
			->set('claim_token', $update->createNamedParameter($token))
			->set('updated_at', $update->createNamedParameter($this->time->getTime(), IQueryBuilder::PARAM_INT))
			->where($this->eq($update, 'id', $candidate['id']))
			->andWhere($this->eq($update, 'state', 'queued'));
		return $update->executeStatement() === 1 ? $candidate + ['claim_token' => $token] : null;
	}

	/**
	 * @return array{ordinal:int,payload:array}|null
	 */
	public function claimEntry(string $id, string $token): ?array {
		return $this->transaction(function () use ($id, $token): ?array {
			$now = $this->time->getTime();
			$touch = $this->batchUpdate($id, $token);
			$touch->set('updated_at', $touch->createNamedParameter($now, IQueryBuilder::PARAM_INT))->executeStatement();
			if (!$this->isClaimed($id, $token)) {
				return null;
			}
			$select = $this->db->getQueryBuilder();
			$select->select('ordinal', 'payload')->from(self::ITEMS)
				->where($this->eq($select, 'batch_id', $id))
				->andWhere($this->eq($select, 'state', 'queued'))
				->orderBy('ordinal', 'ASC')->setMaxResults(1);
			$candidate = $this->one($select);
			if ($candidate === null) {
				return null;
			}

			$update = $this->db->getQueryBuilder();
			$update->update(self::ITEMS)
				->set('state', $update->createNamedParameter('running'))
				->set('started_at', $update->createNamedParameter($now, IQueryBuilder::PARAM_INT))
				->where($this->eq($update, 'batch_id', $id))
				->andWhere($this->eq($update, 'ordinal', (int)$candidate['ordinal']))
				->andWhere($this->eq($update, 'state', 'queued'));
			if ($update->executeStatement() !== 1) {
				return null;
			}
			return ['ordinal' => (int)$candidate['ordinal'], 'payload' => json_decode($candidate['payload'], true, flags: JSON_THROW_ON_ERROR)];
		});
	}

	public function finishEntry(string $id, string $token, int $ordinal, string $status, ?string $error): bool {
		return $this->transaction(function () use ($id, $token, $ordinal, $status, $error): bool {
			$now = $this->time->getTime();
			$touch = $this->batchUpdate($id, $token);
			$touch->set('updated_at', $touch->createNamedParameter($now, IQueryBuilder::PARAM_INT))->executeStatement();
			if (!$this->isClaimed($id, $token)) {
				return false;
			}
			$qb = $this->db->getQueryBuilder();
			$qb->update(self::ITEMS)
				->set('state', $qb->createNamedParameter($status))
				->set('error', $qb->createNamedParameter($error))
				->set('completed_at', $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT))
				->where($this->eq($qb, 'batch_id', $id))
				->andWhere($this->eq($qb, 'ordinal', $ordinal))
				->andWhere($this->eq($qb, 'state', 'running'));
			return $qb->executeStatement() === 1;
		});
	}

	public function release(string $id, string $token): bool {
		$qb = $this->db->getQueryBuilder();
		$qb->select('state')->from(self::ITEMS)->where($this->eq($qb, 'batch_id', $id))
			->andWhere($qb->expr()->in('state', $qb->createNamedParameter(['queued', 'running'], IQueryBuilder::PARAM_STR_ARRAY)));
		$states = array_column($this->all($qb), 'state');
		if (in_array('running', $states, true)) {
			return false;
		}
		$now = $this->time->getTime();
		$update = $this->batchUpdate($id, $token);
		$update->set('state', $update->createNamedParameter($states === [] ? 'completed' : 'queued'))
			->set('claim_token', $update->createNamedParameter(null))
			->set('updated_at', $update->createNamedParameter($now, IQueryBuilder::PARAM_INT))
			->set('completed_at', $update->createNamedParameter($states === [] ? $now : null));
		return $update->executeStatement() === 1 && $states !== [];
	}

	public function recoverAndPrune(): void {
		$now = $this->time->getTime();
		// The native job runner does not reclaim its reservations for 12 hours.
		$stale = $now - 43200;
		$qb = $this->db->getQueryBuilder();
		$qb->select('id', 'claim_token')->from(self::BATCHES)->where($this->eq($qb, 'state', 'running'))
			->andWhere($qb->expr()->lt('updated_at', $qb->createNamedParameter($stale, IQueryBuilder::PARAM_INT)))
			->setMaxResults(20);
		foreach ($this->all($qb) as $batch) {
			$this->transaction(function () use ($batch, $stale, $now): void {
				$update = $this->batchUpdate($batch['id'], $batch['claim_token']);
				$update->set('updated_at', $update->createNamedParameter($now, IQueryBuilder::PARAM_INT))
					->andWhere($update->expr()->lt('updated_at', $update->createNamedParameter($stale, IQueryBuilder::PARAM_INT)));
				if ($update->executeStatement() !== 1) {
					return;
				}
				$items = $this->db->getQueryBuilder();
				$items->update(self::ITEMS)->set('state', $items->createNamedParameter('uncertain'))
					->set('error', $items->createNamedParameter('worker_interrupted'))
					->set('completed_at', $items->createNamedParameter($now, IQueryBuilder::PARAM_INT))
					->where($this->eq($items, 'batch_id', $batch['id']))
					->andWhere($this->eq($items, 'state', 'running'));
				$items->executeStatement();
				// A started operation can have taken effect. Resume only entries that never started.
				$this->release($batch['id'], $batch['claim_token']);
			});
		}

		$history = $this->db->getQueryBuilder();
		$history->select('id')->from(self::BATCHES)->where($this->eq($history, 'state', 'completed'))
			->andWhere($history->expr()->lt('completed_at', $history->createNamedParameter($now - 7 * 86400, IQueryBuilder::PARAM_INT)))
			->setMaxResults(20);
		$this->deleteBatches(array_column($this->all($history), 'id'));
	}

	private function deleteBatches(array $ids): void {
		if ($ids === []) {
			return;
		}
		$this->transaction(function () use ($ids): void {
			// Workers acquire the batch row before updating an entry. Deletion uses the same lock order.
			foreach ([self::BATCHES => 'id', self::ITEMS => 'batch_id'] as $table => $key) {
				$delete = $this->db->getQueryBuilder();
				$delete->delete($table)->where($delete->expr()->in($key, $delete->createNamedParameter($ids, IQueryBuilder::PARAM_STR_ARRAY)));
				$delete->executeStatement();
			}
		});
	}

	private function batchUpdate(string $id, string $token): IQueryBuilder {
		$qb = $this->db->getQueryBuilder();
		return $qb->update(self::BATCHES)->where($this->eq($qb, 'id', $id))
			->andWhere($this->eq($qb, 'claim_token', $token))
			->andWhere($this->eq($qb, 'state', 'running'));
	}

	private function isClaimed(string $id, string $token): bool {
		$qb = $this->db->getQueryBuilder();
		$qb->select('id')->from(self::BATCHES)->where($this->eq($qb, 'id', $id))
			->andWhere($this->eq($qb, 'claim_token', $token))
			->andWhere($this->eq($qb, 'state', 'running'));
		return $this->one($qb) !== null;
	}

	private function presentBatch(array $batch): array {
		return [
			'id' => $batch['id'],
			'operation' => $batch['operation'],
			'mode' => 'server',
			'status' => $batch['state'],
			'total' => (int)$batch['entry_count'],
			'createdAt' => (int)$batch['created_at'],
			'updatedAt' => (int)$batch['updated_at'],
			'completedAt' => isset($batch['completed_at']) ? (int)$batch['completed_at'] : null,
		];
	}

	private function presentEntry(array $row): array {
		$payload = json_decode($row['payload'], true, flags: JSON_THROW_ON_ERROR);
		return [
			'ordinal' => (int)$row['ordinal'],
			'source' => $payload['source'],
			'destination' => $payload['destination'] ?? null,
			'fileId' => $payload['fileId'] ?? null,
			'overwrite' => $payload['overwrite'] ?? false,
			'status' => $row['state'],
			'error' => $row['error'],
			'startedAt' => isset($row['started_at']) ? (int)$row['started_at'] : null,
			'completedAt' => isset($row['completed_at']) ? (int)$row['completed_at'] : null,
		];
	}

	private function publicScope(IQueryBuilder $qb, bool $public): string {
		return $public ? $qb->expr()->isNotNull('public_context') : $qb->expr()->isNull('public_context');
	}

	private function eq(IQueryBuilder $qb, string $name, string|int $value): mixed {
		return $qb->expr()->eq($name, $qb->createNamedParameter($value, is_int($value) ? IQueryBuilder::PARAM_INT : IQueryBuilder::PARAM_STR));
	}

	private function one(IQueryBuilder $qb): ?array {
		$result = $qb->executeQuery();
		try {
			return $result->fetchAssociative() ?: null;
		} finally {
			$result->closeCursor();
		}
	}

	private function all(IQueryBuilder $qb): array {
		$result = $qb->executeQuery();
		try {
			return $result->fetchAll();
		} finally {
			$result->closeCursor();
		}
	}

	private function insert(string $table, array $values): void {
		$qb = $this->db->getQueryBuilder()->insert($table);
		foreach ($values as $column => $value) {
			$qb->setValue($column, $qb->createNamedParameter($value, is_int($value) ? IQueryBuilder::PARAM_INT : IQueryBuilder::PARAM_STR));
		}
		$qb->executeStatement();
	}

	private function transaction(callable $callback): mixed {
		$this->db->beginTransaction();
		try {
			$result = $callback();
			$this->db->commit();
			return $result;
		} catch (Throwable $error) {
			$this->db->rollBack();
			throw $error;
		}
	}
}
