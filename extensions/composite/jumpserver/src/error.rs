use extension_protocol::error::{ErrorCode, ProtocolError, error_codes};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;

pub(crate) type ProviderResult = Result<Value, Box<ProtocolError>>;

pub(crate) fn boxed_error(code: ErrorCode, message: impl Into<String>) -> Box<ProtocolError> {
    Box::new(ProtocolError::new(code, message))
}

pub(crate) fn invalid_params(message: impl Into<String>) -> Box<ProtocolError> {
    boxed_error(error_codes::INVALID_PARAMS, message)
}

pub(crate) fn auth_failed(message: impl Into<String>) -> Box<ProtocolError> {
    boxed_error(error_codes::AUTH_FAILED, message)
}

pub(crate) fn resource_error() -> Box<ProtocolError> {
    boxed_error(
        error_codes::RESOURCE_CLOSED,
        "RESOURCE_CLOSED: JumpServer resource is not open",
    )
}

pub(crate) fn login_required() -> Box<ProtocolError> {
    auth_failed("LOGIN_REQUIRED: JumpServer session expired; reauthenticate")
}

pub(crate) fn upstream(message: impl Into<String>) -> Box<ProtocolError> {
    boxed_error(error_codes::IO_CONNECTION_REFUSED, message)
}

pub(crate) fn parse_params<T: DeserializeOwned>(value: Value) -> Result<T, Box<ProtocolError>> {
    serde_json::from_value(value).map_err(|error| invalid_params(error.to_string()))
}

pub(crate) fn serialize<T: Serialize>(value: T) -> ProviderResult {
    serde_json::to_value(value).map_err(|error| invalid_params(error.to_string()))
}
