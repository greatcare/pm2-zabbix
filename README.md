# PM2 monitoring tool for Zabbix

## What it is
This is a Node.js-powered daemon and utility that monitors a [PM2](https://github.com/Unitech/pm2) instance and sends status updates to the Zabbix server monitoring solution.

### Features
* Automatically discovers processes managed by PM2
* Reports Node.js process status, CPU usage, memory usage and restart count
* Monitors the PM2 God Daemon itself for status, resource usage and PID changes
* Provides a Zabbix item template for easy installation

### Architecture

pm2-zabbix operates in two ways: as a script called by the Agent used for item discovery, and by a stand-alone executable that runs in the background and periodically sends updates for data items using zabbix_sender. If all relevant items already exist on the server and no automatic discovery (LLD) is required, integration with the Agent via UserParameters is optional.

## Installation

### Prerequisites

This module requires the `zabbix_sender` binary and a Zabbix agent configuration. It supports Agent 2 and the classic agent. Install the sender using your distribution's package manager (it may be a separate `zabbix-sender` package). The bundled template targets Zabbix 7.4; the collector has been updated for Node.js 24 and PM2 7.

### Installing

Begin by installing the module (as root) on the server that you run PM2 on:
```
# npm install -g pm2-zabbix
```

This installs a `pm2-zabbix` executable in your **$PATH**. Alternatively, you can choose a directory to your liking and perform a local install there, or clone this repository - the relevant script is `monitor.js`.

### Testing discovery

To see if the tool can detect your running PM2 processes, switch to the user that runs PM2 and then:
```
$ pm2-zabbix --discover
```

This should print a JSON with a familiar-looking list of processes such as this one:

```json
{
        "data": [
                {
                        "{#PROCESS_ID}": "index-0",
                        "{#PROCESS_NAME}": "index"
                },
                {
                        "{#PROCESS_ID}": "index-1",
                        "{#PROCESS_NAME}": "index"
                }
        ]
}
```
(If the list is empty, inspect `pm2 l` and see if your processes are really there.)

The above is a JSON object compatible with the Zabbix LLD protocol. It tells us that two items (in our case, processes) have been discovered - two instances of the same index.js application launched with PM2. An appropriate template installed on the Zabbix server may use this information to automatically create items.

### Testing Zabbix connectivity

The asynchronous background monitoring protocol uses `zabbix_sender` to send data items to the server. By default, configuration parameters are taken from `/etc/zabbix/zabbix_agentd.conf`, as before. If that file is absent and `/etc/zabbix/zabbix_agent2.conf` exists, the Agent 2 configuration is used instead, including its server address and authentication settings. Use `--config=/path/to/config` (or `ZABBIX_CONFIG`) to select another file. The monitor user must be able to read it and any referenced TLS key. Use the existing `--hostname` option if the Zabbix technical hostname differs from the system hostname. The monitoring mode can be started using:
```
$ pm2-zabbix --monitor
```
(add --debug for additional logging)

The above launches a process that connects to the current user's PM2 instance (or launches a new one if necessary) and starts sending updates in the background. For a custom PM2 directory, set the same `PM2_HOME` for both the monitor and discovery.


### Running the monitoring daemon

`pm2-zabbix` is just a Node.js script, which could be launched from pm2. However, this setup is not recommended, since the monitoring tool also monitors the status of the pm2 God Daemon itself. Instead, it is best to install a proper start-up script, specific for your distro's init system, and launch the daemon in parallel to pm2.

An example sysvinit script and a systemd unit file are provided in the `install/init/` directory of this repository. These most likely need to be customized for your local install - in particular, the user name will have to be changed to match the system user that you run pm2 as.

### Configuring the Zabbix Agent

For the monitoring server to know what processes exist on the PM2 host, it needs to perform [Low-Level Discovery](https://www.zabbix.com/documentation/7.4/en/manual/discovery/low_level_discovery). A special data item is appointed that the Zabbix Agent will query. On the target host, the item must be defined as a `UserParameter`. An example configuration file that accomplishes this is provided in the `install/zabbix-agent/` directory - install it in a directory included by your agent configuration, usually `/etc/zabbix/zabbix_agent2.d/` for Agent 2 or `/etc/zabbix/zabbix_agentd.d/` for the classic agent. Adapt the example username and executable path for your installation, as before, then restart the agent.

### Configuring the Zabbix Server

A template needs to be installed (and assigned to a host) that tells Zabbix of the possible items to monitor, and establishes a default set of triggers and discovery rules for dynamically finding processes.

The default template file can be found in `install/zabbix-server/` - upload it via the Zabbix management  web UI and assign it to the hosts that you intend to be monitoring PM2 on. Appropriate keys will be created automatically. The discovery rule uses active agent checks. Existing item keys, value types, history/trend periods, trigger severities and thresholds are retained; process names and units are corrected. Template expressions are updated to Zabbix 7.4 syntax, and the daemon status check uses the `offline` value returned by the collector.

## Logging

This program can log messages to the standard output in the `bunyan` JSON format. It is possible to obtain detailed diagnostic information by launching with a `LOG_LEVEL` variable set to one of bunyan's levels. Example:
```
LOG_LEVEL=info pm2-zabbix --monitor
```

By default, the `warn` level is used - only errors/warnings result in log messages. Try debug/trace for more under-the-hood insight (`trace` also enables execution log of the underlying `zabbix_sender` binary). The log can be piped through the bunyan CLI tool for prettier formatting.

Note that, in `--discover` mode, in order to avoid amalgamating discovery JSON output for Zabbix and the log output, all logs are sent to `stderr` instead.

## Tests

From a source checkout, run `npm ci` and `npm test` (the template test uses Python 3's standard XML parser). `npm run test:integration` starts disposable PM2 processes in an isolated `PM2_HOME`, checks discovery and captures two sender cycles. It requires local Unix sockets and does not use your application daemon.

## Troubleshooting

If you run into any trouble, be sure to check the [Troubleshooting guide](Troubleshooting.md) as well the issue tracker.

## License
MIT - see the `LICENSE` file.
