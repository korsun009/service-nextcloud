<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-only
 */

namespace OCA\Files_External\Tests\Storage;

use OCA\Files_External\Lib\Storage\FTP;
use OCA\Files_External\Lib\Storage\FtpConnection;
use OCP\Files\StorageNotAvailableException;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

// A test double owns no native FTP connection to close at shutdown.
abstract class DisconnectedFtpConnection extends FtpConnection {
	public function __destruct() {
	}
}

class FtpDirectoryListingTest extends TestCase {
	private function connection(): FtpConnection&MockObject {
		return $this->getMockBuilder(DisconnectedFtpConnection::class)
			->disableOriginalConstructor()
			->onlyMethods(['nlist', 'mlsd'])
			->getMock();
	}

	private function storage(FtpConnection $connection): FTP {
		$storage = new FTP(['host' => 'example.test', 'user' => 'test', 'password' => '']);
		(new \ReflectionProperty(FTP::class, 'connection'))->setValue($storage, $connection);
		return $storage;
	}

	public function testSuccessfulEmptyListingDoesNotRetry(): void {
		$connection = $this->connection();
		$connection->expects($this->once())->method('nlist')->willReturn([]);
		$connection->expects($this->never())->method('mlsd');
		$handle = $this->storage($connection)->opendir('empty');
		$this->assertFalse(readdir($handle));
		closedir($handle);
	}

	public function testMetadataFallbackPreservesRealChildren(): void {
		$connection = $this->connection();
		$connection->expects($this->once())->method('nlist')->willReturn(false);
		$connection->expects($this->once())->method('mlsd')->willReturn([
			['type' => 'cdir', 'name' => '.'],
			['type' => 'dir', 'name' => 'sub'],
			['type' => 'file', 'name' => 'a #%.txt'],
			['type' => 'pdir', 'name' => '..'],
		]);
		$handle = $this->storage($connection)->opendir('parent');
		$this->assertSame('sub', readdir($handle));
		$this->assertSame('a #%.txt', readdir($handle));
		$this->assertFalse(readdir($handle));
		closedir($handle);
	}

	public function testUnlistableDirectoryIsNotEmpty(): void {
		$connection = $this->connection();
		$connection->expects($this->once())->method('nlist')->willReturn(false);
		$connection->expects($this->once())->method('mlsd')->willReturn(false);
		$this->expectException(StorageNotAvailableException::class);
		$this->storage($connection)->opendir('unavailable');
	}

	public function testFailedMetadataScanDoesNotYieldAnEmptyDirectory(): void {
		$connection = $this->connection();
		$connection->expects($this->once())->method('mlsd')->willReturn(false);
		$this->expectException(StorageNotAvailableException::class);
		iterator_to_array($this->storage($connection)->getDirectoryContent('unavailable'));
	}
}
