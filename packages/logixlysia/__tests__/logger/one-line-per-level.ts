import { createLogger } from '../../src/logger'

const logger = createLogger({ config: { disableFileLogging: true } })
const request = new Request('http://localhost/pay')
const context = { note: 'x'.repeat(300) }

logger.debug(request, 'cache miss', context)
logger.info(request, 'paid', context)
logger.warn(request, 'retried', context)
logger.error(request, 'card declined', context)
