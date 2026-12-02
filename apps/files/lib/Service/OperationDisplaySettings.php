<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Files\Service;

use OCA\Files\AppInfo\Application;
use OCP\Config\IUserConfig;
use OCP\IAppConfig;

class OperationDisplaySettings {
	public const PERSONAL_KEY = 'operations_beta';
	public const DEFAULT_KEY = 'operations_beta_default';

	public function __construct(
		private IAppConfig $appConfig,
		private IUserConfig $userConfig,
	) {
	}

	public function getDefault(): bool {
		return $this->appConfig->getValueBool(Application::APP_ID, self::DEFAULT_KEY, false);
	}

	public function setDefault(bool $enabled): void {
		$this->appConfig->setValueBool(Application::APP_ID, self::DEFAULT_KEY, $enabled);
	}

	public function applyDefaultToEveryone(): void {
		$this->userConfig->deleteKey(Application::APP_ID, self::PERSONAL_KEY);
	}
}
