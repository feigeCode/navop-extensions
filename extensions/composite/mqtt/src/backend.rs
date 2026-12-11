//! rumqttc v4/v5 适配层：向连接状态机提供统一的客户端、事件和错误。

use std::time::Duration;

use rumqttc::{AsyncClient, Event, EventLoop, Incoming, MqttOptions, v5};

use crate::pubsub::MQTT_MESSAGE_CHANNEL_CAPACITY;
use crate::types::{MqttConnectionConfig, MqttError, MqttMessage, MqttProtocolVersion, MqttQos};

#[derive(Clone)]
pub(super) enum BrokerClient {
    V4(AsyncClient),
    V5(v5::AsyncClient),
}

pub(super) enum BrokerEventLoop {
    V4(Box<EventLoop>),
    V5(Box<v5::EventLoop>),
}

pub(super) enum BrokerEvent {
    Connected,
    Disconnected,
    Publish(MqttMessage),
    Other,
}

pub(super) enum BrokerError {
    FatalAuth(String),
    Connection(String),
}

impl BrokerError {
    fn v4(error: rumqttc::ConnectionError) -> Self {
        let fatal = matches!(
            error,
            rumqttc::ConnectionError::ConnectionRefused(
                rumqttc::ConnectReturnCode::BadUserNamePassword
                    | rumqttc::ConnectReturnCode::NotAuthorized
            )
        );
        Self::new(fatal, error.to_string())
    }

    fn v5(error: v5::ConnectionError) -> Self {
        let fatal = matches!(
            error,
            v5::ConnectionError::ConnectionRefused(
                v5::mqttbytes::v5::ConnectReturnCode::BadUserNamePassword
                    | v5::mqttbytes::v5::ConnectReturnCode::NotAuthorized
            )
        );
        Self::new(fatal, error.to_string())
    }

    fn new(fatal: bool, error: String) -> Self {
        if fatal {
            Self::FatalAuth(format!(
                "mqtt broker refused the connection (bad username or password): {error}"
            ))
        } else {
            Self::Connection(error)
        }
    }
}

fn map_v4_qos(qos: MqttQos) -> rumqttc::QoS {
    match qos {
        MqttQos::AtMostOnce => rumqttc::QoS::AtMostOnce,
        MqttQos::AtLeastOnce => rumqttc::QoS::AtLeastOnce,
        MqttQos::ExactlyOnce => rumqttc::QoS::ExactlyOnce,
    }
}

fn map_v5_qos(qos: MqttQos) -> v5::mqttbytes::QoS {
    match qos {
        MqttQos::AtMostOnce => v5::mqttbytes::QoS::AtMostOnce,
        MqttQos::AtLeastOnce => v5::mqttbytes::QoS::AtLeastOnce,
        MqttQos::ExactlyOnce => v5::mqttbytes::QoS::ExactlyOnce,
    }
}

fn username(config: &MqttConnectionConfig) -> Option<(&str, String)> {
    config
        .username
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(|username| (username, config.password.clone().unwrap_or_default()))
}

impl BrokerClient {
    pub(super) fn new(
        config: &MqttConnectionConfig,
        client_id: String,
        host: String,
    ) -> Result<(Self, BrokerEventLoop), MqttError> {
        let broker_addr = crate::builtin::broker_addr(config, &host)?;
        let transport = crate::builtin::build_transport(config)?;
        match config.protocol_version {
            MqttProtocolVersion::V3_1_1 => {
                let mut options = MqttOptions::new(client_id, broker_addr, config.port);
                options.set_keep_alive(Duration::from_secs(config.keep_alive_secs.max(1)));
                options.set_clean_session(config.clean_session);
                options.set_transport(transport);
                if let Some((username, password)) = username(config) {
                    options.set_credentials(username.to_string(), password);
                }
                if let Some(will) = &config.last_will {
                    options.set_last_will(rumqttc::LastWill::new(
                        will.topic.clone(),
                        will.payload.clone(),
                        map_v4_qos(will.qos),
                        will.retain,
                    ));
                }
                let (client, event_loop) = AsyncClient::new(options, MQTT_MESSAGE_CHANNEL_CAPACITY);
                Ok((Self::V4(client), BrokerEventLoop::V4(Box::new(event_loop))))
            }
            MqttProtocolVersion::V5 => {
                let mut options = v5::MqttOptions::new(client_id, broker_addr, config.port);
                options.set_keep_alive(Duration::from_secs(config.keep_alive_secs.max(1)));
                options.set_clean_start(config.clean_session);
                options.set_session_expiry_interval(Some(if config.clean_session {
                    0
                } else {
                    u32::MAX
                }));
                options.set_transport(transport);
                if let Some((username, password)) = username(config) {
                    options.set_credentials(username.to_string(), password);
                }
                if let Some(will) = &config.last_will {
                    options.set_last_will(v5::mqttbytes::v5::LastWill::new(
                        will.topic.clone(),
                        will.payload.clone(),
                        map_v5_qos(will.qos),
                        will.retain,
                        None,
                    ));
                }
                let (client, event_loop) =
                    v5::AsyncClient::new(options, MQTT_MESSAGE_CHANNEL_CAPACITY);
                Ok((Self::V5(client), BrokerEventLoop::V5(Box::new(event_loop))))
            }
        }
    }

    pub(super) async fn publish(
        &self,
        topic: &str,
        payload: &[u8],
        qos: MqttQos,
        retain: bool,
    ) -> Result<(), String> {
        match self {
            Self::V4(client) => client
                .publish(topic, map_v4_qos(qos), retain, payload.to_vec())
                .await
                .map_err(|error| error.to_string()),
            Self::V5(client) => client
                .publish(topic, map_v5_qos(qos), retain, payload.to_vec())
                .await
                .map_err(|error| error.to_string()),
        }
    }

    pub(super) async fn subscribe(&self, topic: &str, qos: MqttQos) -> Result<(), String> {
        match self {
            Self::V4(client) => client
                .subscribe(topic, map_v4_qos(qos))
                .await
                .map_err(|error| error.to_string()),
            Self::V5(client) => client
                .subscribe(topic, map_v5_qos(qos))
                .await
                .map_err(|error| error.to_string()),
        }
    }

    pub(super) async fn unsubscribe(&self, topic: &str) -> Result<(), String> {
        match self {
            Self::V4(client) => client
                .unsubscribe(topic)
                .await
                .map_err(|error| error.to_string()),
            Self::V5(client) => client
                .unsubscribe(topic)
                .await
                .map_err(|error| error.to_string()),
        }
    }

    pub(super) async fn disconnect(&self) -> Result<(), String> {
        match self {
            Self::V4(client) => client.disconnect().await.map_err(|error| error.to_string()),
            Self::V5(client) => client.disconnect().await.map_err(|error| error.to_string()),
        }
    }
}

impl BrokerEventLoop {
    pub(super) async fn poll(&mut self) -> Result<BrokerEvent, BrokerError> {
        match self {
            Self::V4(event_loop) => match event_loop.poll().await.map_err(BrokerError::v4)? {
                Event::Incoming(Incoming::ConnAck(_)) => Ok(BrokerEvent::Connected),
                Event::Incoming(Incoming::Disconnect) => Ok(BrokerEvent::Disconnected),
                Event::Incoming(Incoming::Publish(publish)) => {
                    Ok(BrokerEvent::Publish(MqttMessage {
                        topic: publish.topic,
                        payload: publish.payload.to_vec(),
                        qos: MqttQos::from_u8(publish.qos as u8).unwrap_or_default(),
                        retain: publish.retain,
                        received_at: chrono::Utc::now(),
                    }))
                }
                _ => Ok(BrokerEvent::Other),
            },
            Self::V5(event_loop) => match event_loop.poll().await.map_err(BrokerError::v5)? {
                v5::Event::Incoming(v5::mqttbytes::v5::Packet::ConnAck(_)) => {
                    Ok(BrokerEvent::Connected)
                }
                v5::Event::Incoming(v5::mqttbytes::v5::Packet::Disconnect(_)) => {
                    Ok(BrokerEvent::Disconnected)
                }
                v5::Event::Incoming(v5::mqttbytes::v5::Packet::Publish(publish)) => {
                    Ok(BrokerEvent::Publish(MqttMessage {
                        topic: String::from_utf8_lossy(&publish.topic).into_owned(),
                        payload: publish.payload.to_vec(),
                        qos: MqttQos::from_u8(publish.qos as u8).unwrap_or_default(),
                        retain: publish.retain,
                        received_at: chrono::Utc::now(),
                    }))
                }
                _ => Ok(BrokerEvent::Other),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auth_errors_are_fatal_for_both_protocols() {
        let v4 = BrokerError::v4(rumqttc::ConnectionError::ConnectionRefused(
            rumqttc::ConnectReturnCode::BadUserNamePassword,
        ));
        assert!(matches!(v4, BrokerError::FatalAuth(_)));
        let v5 = BrokerError::v5(v5::ConnectionError::ConnectionRefused(
            v5::mqttbytes::v5::ConnectReturnCode::NotAuthorized,
        ));
        assert!(matches!(v5, BrokerError::FatalAuth(_)));
        let retry = BrokerError::v5(v5::ConnectionError::ConnectionRefused(
            v5::mqttbytes::v5::ConnectReturnCode::ServerBusy,
        ));
        assert!(matches!(retry, BrokerError::Connection(_)));
    }

    #[test]
    fn v5_persistent_session_has_nonzero_expiry() {
        let config = MqttConnectionConfig {
            protocol_version: MqttProtocolVersion::V5,
            clean_session: false,
            ..MqttConnectionConfig::default()
        };
        let (client, event_loop) =
            BrokerClient::new(&config, "client".into(), "127.0.0.1".into()).unwrap();
        assert!(matches!(client, BrokerClient::V5(_)));
        let BrokerEventLoop::V5(event_loop) = event_loop else {
            panic!("应创建 v5 event loop");
        };
        assert!(!event_loop.options.clean_start());
        assert_eq!(event_loop.options.session_expiry_interval(), Some(u32::MAX));
    }
}
