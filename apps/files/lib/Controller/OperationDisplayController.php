<?php

declare(strict_types=1);

/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\Files\Controller;

use OCA\Files\Service\OperationDisplaySettings;
use OCP\AppFramework\Http\Attribute\OpenAPI;
use OCP\AppFramework\Http\Attribute\Route;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\OCSController;
use OCP\IRequest;

class OperationDisplayController extends OCSController {
	public function __construct(
		string $appName,
		IRequest $request,
		private OperationDisplaySettings $operationDisplaySettings,
	) {
		parent::__construct($appName, $request);
	}

	#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
	#[Route(type: Route::TYPE_API, verb: 'PUT', url: '/api/v1/operation-display/default')]
	public function setDefault(bool $enabled): DataResponse {
		$this->operationDisplaySettings->setDefault($enabled);
		return new DataResponse(['enabled' => $enabled]);
	}

	#[OpenAPI(scope: OpenAPI::SCOPE_IGNORE)]
	#[Route(type: Route::TYPE_API, verb: 'POST', url: '/api/v1/operation-display/apply-default')]
	public function applyDefault(): DataResponse {
		$this->operationDisplaySettings->applyDefaultToEveryone();
		return new DataResponse(['enabled' => $this->operationDisplaySettings->getDefault()]);
	}
}
